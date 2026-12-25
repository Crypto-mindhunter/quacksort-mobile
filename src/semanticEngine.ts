import { Image, Platform } from 'react-native';
import { Directory, DownloadTask, File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import type { InferenceSession, Tensor as OrtTensor } from 'onnxruntime-react-native';
import jpeg from 'jpeg-js';
import { sha256File } from 'quacksort-file-hash';
import type { ApiPhoto } from './api';
import { resolvePhotoSourceUri } from './localLibrary';

const BASE_URL =
  'https://raw.githubusercontent.com/Xiaon67/semantic-picker-search/41450c11c355e6f79a9cec61c7786af73caa7c01/app/src/main/assets/mobileclip';
const SEMANTIC_DIRECTORY = new Directory(Paths.document, 'quacksort-models', 'mobileclip-s0');
const SEMANTIC_STATUS_FILE = new File(SEMANTIC_DIRECTORY, 'ready.json');
const SEMANTIC_VERSION = 'mobileclip-s0@41450c11+lab-v1';
const ASSETS = [
  {
    name: 'vision_model.onnx',
    url: `${BASE_URL}/vision_model.onnx`,
    size: 45_543_630,
    hash: '17d3c037b1d488c10c50e09f6009ea5a198caef4e0e8f4ea5617b7cb2d067ac0',
  },
  {
    name: 'text_model_fp16.onnx',
    url: `${BASE_URL}/text_model_fp16.onnx`,
    size: 84_971_030,
    hash: '2f74b7b3abd9f3a70dcc60115f627bbadb9534606ac841400f9841f49bf980cc',
  },
  {
    name: 'tokenizer.json',
    url: `${BASE_URL}/tokenizer.json`,
    size: 2_224_081,
    hash: '72ed5c96db5729294468543e4bc75fce14ca63f58e37300290189ba1c1e52b85',
  },
] as const;

type RawImage = {
  rgba: Uint8Array;
  width: number;
  height: number;
};

type TokenizerModel = {
  vocab: Record<string, number>;
  merges: string[];
};

let visionSession: InferenceSession | null = null;
let textSession: InferenceSession | null = null;
let ortModule: typeof import('onnxruntime-react-native') | null = null;
let tokenizerModel: TokenizerModel | null = null;

async function getOrtModule(): Promise<typeof import('onnxruntime-react-native')> {
  if (!ortModule) ortModule = await import('onnxruntime-react-native');
  return ortModule;
}

export function semanticResourcesReady(): boolean {
  if (Platform.OS === 'web') return false;
  return (
    SEMANTIC_STATUS_FILE.exists &&
    ASSETS.every((asset) => new File(SEMANTIC_DIRECTORY, asset.name).exists)
  );
}

export async function downloadSemanticResources(
  onProgress: (percent: number, phase: string) => void,
): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error('Semantic albums are currently Android-only.');
  }
  if (Paths.availableDiskSpace < 190_000_000) {
    throw new Error('Semantic albums need about 190 MB of temporary device space.');
  }
  SEMANTIC_DIRECTORY.create({ idempotent: true, intermediates: true });
  let completedBytes = 0;
  const totalBytes = ASSETS.reduce((sum, asset) => sum + asset.size, 0);
  for (const asset of ASSETS) {
    const destination = new File(SEMANTIC_DIRECTORY, `${asset.name}.download`);
    if (destination.exists) destination.delete();
    onProgress(
      Math.round((completedBytes / totalBytes) * 90),
      `Downloading ${asset.name}`,
    );
    const task = new DownloadTask(asset.url, destination, {
      onProgress: ({ bytesWritten, totalBytes: assetTotal }) => {
        const downloaded = assetTotal ? Math.min(bytesWritten, asset.size) : bytesWritten;
        onProgress(
          Math.min(90, Math.round(((completedBytes + downloaded) / totalBytes) * 90)),
          `Downloading semantic model`,
        );
      },
    });
    const downloaded = await task.downloadAsync();
    if (!downloaded || downloaded.size !== asset.size) {
      destination.delete();
      throw new Error(`${asset.name} was incomplete. Please retry on a stable connection.`);
    }
    onProgress(92, `Verifying ${asset.name}`);
    const hash = await sha256File(downloaded.uri);
    if (hash !== asset.hash) {
      downloaded.delete();
      throw new Error(`${asset.name} did not pass SHA-256 verification.`);
    }
    await downloaded.copy(new File(SEMANTIC_DIRECTORY, asset.name), { overwrite: true });
    downloaded.delete();
    completedBytes += asset.size;
  }
  await SEMANTIC_STATUS_FILE.write(
    JSON.stringify({
      model: 'MobileCLIP-S0',
      source: BASE_URL,
      version: SEMANTIC_VERSION,
      license: 'Apple Machine Learning Research Model License; research/demo only',
      installedAt: new Date().toISOString(),
    }),
  );
  onProgress(100, 'Semantic albums ready');
}

async function loadSessions(): Promise<
  [InferenceSession, InferenceSession, TokenizerModel]
> {
  if (visionSession && textSession && tokenizerModel) {
    return [visionSession, textSession, tokenizerModel];
  }
  const { InferenceSession: RuntimeInferenceSession } = await getOrtModule();
  visionSession = await RuntimeInferenceSession.create(
    new File(SEMANTIC_DIRECTORY, 'vision_model.onnx').uri,
    {
      graphOptimizationLevel: 'all',
      intraOpNumThreads: 2,
      executionProviders: [
        { name: 'xnnpack' },
        { name: 'cpu', useArena: true },
      ],
    },
  );
  textSession = await RuntimeInferenceSession.create(
    new File(SEMANTIC_DIRECTORY, 'text_model_fp16.onnx').uri,
    {
      graphOptimizationLevel: 'basic',
      intraOpNumThreads: 4,
      executionProviders: [{ name: 'cpu', useArena: true }],
    },
  );
  const tokenizer = JSON.parse(
    await new File(SEMANTIC_DIRECTORY, 'tokenizer.json').text(),
  ) as { model: TokenizerModel };
  tokenizerModel = tokenizer.model;
  return [visionSession, textSession, tokenizerModel];
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function normalizeEmbedding(values: number[]): number[] {
  if (!values.every(Number.isFinite)) {
    throw new Error('Semantic model returned an invalid embedding.');
  }
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  if (norm < 1e-12) throw new Error('Semantic model returned an empty embedding.');
  return values.map((value) => value / norm);
}

async function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (error) => reject(error),
    );
  });
}

async function decodeSemanticImage(uri: string): Promise<RawImage> {
  const original = await getImageSize(uri);
  const scale = 256 / Math.min(original.width, original.height);
  const resized = await ImageManipulator.manipulateAsync(
    uri,
    [
      {
        resize: {
          width: Math.max(1, Math.round(original.width * scale)),
          height: Math.max(1, Math.round(original.height * scale)),
        },
      },
      { crop: {
        originX: Math.max(0, Math.floor((original.width * scale - 256) / 2)),
        originY: Math.max(0, Math.floor((original.height * scale - 256) / 2)),
        width: 256,
        height: 256,
      } },
    ],
    { compress: 1, format: ImageManipulator.SaveFormat.JPEG },
  );
  const bytes = new Uint8Array(await new File(resized.uri).arrayBuffer());
  const decoded = jpeg.decode(bytes, { useTArray: true });
  return { rgba: decoded.data, width: decoded.width, height: decoded.height };
}

async function encodeImage(uri: string, session: InferenceSession): Promise<number[]> {
  const { Tensor } = await getOrtModule();
  const image = await decodeSemanticImage(uri);
  const input = new Float32Array(3 * 256 * 256);
  const plane = 256 * 256;
  for (let index = 0; index < plane; index += 1) {
    input[index] = image.rgba[index * 4] / 255;
    input[plane + index] = image.rgba[index * 4 + 1] / 255;
    input[2 * plane + index] = image.rgba[index * 4 + 2] / 255;
  }
  const result = await session.run(
    {
      [session.inputNames[0]]: new Tensor('float32', input, [1, 3, 256, 256]),
    },
    session.outputNames,
  );
  return normalizeEmbedding(
    Array.from((result[session.outputNames[0]] as OrtTensor).data as Float32Array),
  );
}

function bytesToUnicode(): Map<number, string> {
  const bs = [
    ...Array.from({ length: 94 }, (_, index) => index + 33),
    ...Array.from({ length: 12 }, (_, index) => index + 161),
    ...Array.from({ length: 82 }, (_, index) => index + 174),
  ];
  const cs = [...bs];
  let extra = 0;
  for (let byte = 0; byte < 256; byte += 1) {
    if (!bs.includes(byte)) {
      bs.push(byte);
      cs.push(256 + extra);
      extra += 1;
    }
  }
  return new Map(bs.map((byte, index) => [byte, String.fromCharCode(cs[index])]));
}

function clipTokenizer(text: string, model: TokenizerModel): bigint[] {
  const cleaned = text
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
  const byteEncoder = bytesToUnicode();
  const ranks = new Map<string, number>(
    model.merges.map((line, index) => [line, index]),
  );
  const tokens = [49406];
  const pieces =
    cleaned.match(/'s|'t|'re|'ve|'m|'ll|'d|[\\p{L}]+|[\\p{N}]|[^\\s\\p{L}\\p{N}]+/gu) ||
    [];

  const bpe = (piece: string): string[] => {
    const bytes = new TextEncoder().encode(piece);
    const encoded = [...bytes]
      .map((byte) => byteEncoder.get(byte) || '?')
      .join('');
    let symbols = [...encoded].map((character, index) =>
      index === encoded.length - 1 ? `${character}</w>` : character,
    );
    while (symbols.length > 1) {
      let bestPair = '';
      let bestRank = Number.POSITIVE_INFINITY;
      for (let index = 0; index < symbols.length - 1; index += 1) {
        const pair = `${symbols[index]} ${symbols[index + 1]}`;
        const rank = ranks.get(pair);
        if (rank !== undefined && rank < bestRank) {
          bestPair = pair;
          bestRank = rank;
        }
      }
      if (!bestPair) break;
      const [first, second] = bestPair.split(' ');
      const merged: string[] = [];
      for (let index = 0; index < symbols.length; index += 1) {
        if (
          symbols[index] === first &&
          symbols[index + 1] === second
        ) {
          merged.push(`${first}${second}`);
          index += 1;
        } else {
          merged.push(symbols[index]);
        }
      }
      symbols = merged;
    }
    return symbols;
  };

  for (const piece of pieces) {
    for (const token of bpe(piece)) {
      if (tokens.length >= 76) break;
      tokens.push(model.vocab[token] ?? 49407);
    }
    if (tokens.length >= 76) break;
  }
  tokens.push(49407);
  const padded = Array.from({ length: 77 }, (_, index) =>
    BigInt(tokens[index] ?? 0),
  );
  return padded;
}

async function encodeText(
  text: string,
  session: InferenceSession,
  tokenizer: TokenizerModel,
): Promise<number[]> {
  const { Tensor } = await getOrtModule();
  const encode = async (value: string) => {
    const ids = clipTokenizer(value, tokenizer);
    const tensor = new Tensor('int64', BigInt64Array.from(ids), [1, 77]);
    const result = await session.run(
      { [session.inputNames[0]]: tensor },
      session.outputNames,
    );
    return normalizeEmbedding(
      Array.from((result[session.outputNames[0]] as OrtTensor).data as Float32Array),
    );
  };
  const base = await encode(text);
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const startsWithPrompt =
    /^(a photo|an image|a picture|a screenshot)\b/i.test(text.trim());
  if (wordCount < 1 || wordCount > 5 || startsWithPrompt) return base;
  const prompted = await encode(`a photo of ${text.trim()}`);
  return normalizeEmbedding(
    base.map((value, index) => value * 0.6 + prompted[index] * 0.4),
  );
}

export async function indexPhotosForSemanticAlbums(
  photos: ApiPhoto[],
  onProgress: (completed: number, total: number) => void,
): Promise<Map<string, number[]>> {
  if (!semanticResourcesReady()) {
    throw new Error('Download semantic album resources first.');
  }
  const [vision] = await loadSessions();
  const result = new Map<string, number[]>();
  const pending = photos.filter(
    (photo) => photo.id.startsWith('device-') && !photo.semantic_embedding,
  );
  for (const [index, photo] of pending.entries()) {
    try {
      const uri = await resolvePhotoSourceUri(photo);
      result.set(photo.id, await encodeImage(uri, vision));
    } catch (error) {
      console.error(`Could not index ${photo.original_name} for semantic albums`, error);
    }
    onProgress(index + 1, pending.length);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return result;
}

export async function findPhotosForPrompt(
  photos: ApiPhoto[],
  prompt: string,
  minimumSimilarity = 0.23,
): Promise<ApiPhoto[]> {
  if (!semanticResourcesReady()) {
    throw new Error('Download semantic album resources first.');
  }
  const [, text, tokenizer] = await loadSessions();
  const promptEmbedding = await encodeText(prompt, text, tokenizer);
  return photos
    .map((photo) => ({
      photo,
      similarity: photo.semantic_embedding
        ? photo.semantic_embedding.reduce(
            (sum, value, index) =>
              sum + value * promptEmbedding[index],
            0,
          )
        : -1,
    }))
    .filter((item) => item.similarity >= minimumSimilarity)
    .sort((left, right) => right.similarity - left.similarity)
    .map((item) => item.photo);
}

export function semanticModelSizeMb(): number {
  return Math.round(
    ASSETS.reduce((sum, asset) => sum + asset.size, 0) / 1024 / 1024,
  );
}

export function clampSemanticThreshold(value: number): number {
  return clamp(value, 0.1, 0.8);
}
