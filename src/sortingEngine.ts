import { AppState, Image, Platform } from 'react-native';
import { Directory, DownloadTask, File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import type { InferenceSession, Tensor as OrtTensor } from 'onnxruntime-react-native';
import * as jpeg from 'jpeg-js';
import { sha256File } from 'quacksort-file-hash';
import type { ApiPhoto } from './api';
import type { LocalSortState } from './sortTypes';
import { assignStableClusters, cosine } from './clustering';
import { resolvePhotoSourceUri } from './localLibrary';
import { matchEnrollments } from './identityMatching';
import type { EventEnrollment } from './identityTypes';

const MODEL_URL =
  'https://github.com/deepinsight/insightface/releases/download/model-zoo/buffalo_l.zip';
const MODEL_ZIP_SIZE = 288_621_354;
const MODEL_ZIP_SHA256 =
  '80ffe37d8a5940d59a7384c201a2a38d4741f2f3c51eef46ebb28218a7b0ca2f';
const MODEL_NAMES = ['det_10g.onnx', 'w600k_r50.onnx', '2d106det.onnx'] as const;
const MODEL_METADATA_NAMES = ['MODEL.LICENSE', 'manifest.json'] as const;
const MODEL_DIRECTORY = new Directory(Paths.document, 'quacksort-models', 'buffalo_l');
const MODEL_STATUS_FILE = new File(MODEL_DIRECTORY, 'ready.json');
const MODEL_VERSION = 'buffalo_l@model-zoo-2026-09-03+notebook-baseline-v8';
const PHOTO_TIMEOUT_MS = 45_000;
type JpegCodec = typeof jpeg & {
  encode: (
    image: { width: number; height: number; data: Uint8Array },
    quality?: number,
  ) => { data: Uint8Array };
};
const jpegCodec = jpeg as JpegCodec;

type RawImage = {
  rgba: Uint8Array;
  width: number;
  height: number;
};

type FaceDetection = {
  box: [number, number, number, number];
  score: number;
  landmarks: number[][];
};

type FaceObservation = {
  photoId: string;
  embedding: number[];
  cluster: number;
  score: number;
  thumbnailUri?: string;
  area: number;
  avatarMetrics?: LocalSortState['facesByPhoto'][string][number]['avatarMetrics'];
};

let detectorSession: InferenceSession | null = null;
let recognitionSession: InferenceSession | null = null;
let landmarkSession: InferenceSession | null = null;
let ortModule: typeof import('onnxruntime-react-native') | null = null;

async function getOrtModule(): Promise<typeof import('onnxruntime-react-native')> {
  if (!ortModule) {
    ortModule = await import('onnxruntime-react-native');
  }
  return ortModule;
}

function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (error) => reject(error),
    );
  });
}

async function decodeImage(uri: string, longestSide: number): Promise<{
  image: RawImage;
  originalWidth: number;
  originalHeight: number;
  scale: number;
}> {
  const original = await getImageSize(uri);
  const scale = Math.min(1, longestSide / Math.max(original.width, original.height));
  const resized = await ImageManipulator.manipulateAsync(
    uri,
    [
      {
        resize: {
          width: Math.max(1, Math.round(original.width * scale)),
          height: Math.max(1, Math.round(original.height * scale)),
        },
      },
    ],
    { compress: 1, format: ImageManipulator.SaveFormat.JPEG },
  );
  const bytes = new Uint8Array(await new File(resized.uri).arrayBuffer());
  const decoded = jpeg.decode(bytes, { useTArray: true });
  return {
    image: { rgba: decoded.data, width: decoded.width, height: decoded.height },
    originalWidth: original.width,
    originalHeight: original.height,
    scale,
  };
}

function letterboxToNchw(image: RawImage, size = 640): Float32Array {
  const output = new Float32Array(3 * size * size);
  const channelSize = size * size;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const source = (y * image.width + x) * 4;
      const target = y * size + x;
      output[target] = (image.rgba[source] - 127.5) / 128;
      output[channelSize + target] = (image.rgba[source + 1] - 127.5) / 128;
      output[2 * channelSize + target] = (image.rgba[source + 2] - 127.5) / 128;
    }
  }
  return output;
}

function bilinearPixel(image: RawImage, x: number, y: number, channel: number): number {
  if (x < 0 || y < 0 || x >= image.width - 1 || y >= image.height - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const xWeight = x - x0;
  const yWeight = y - y0;
  const at = (px: number, py: number) =>
    image.rgba[(py * image.width + px) * 4 + channel];
  const top = at(x0, y0) * (1 - xWeight) + at(x0 + 1, y0) * xWeight;
  const bottom = at(x0, y0 + 1) * (1 - xWeight) + at(x0 + 1, y0 + 1) * xWeight;
  return top * (1 - yWeight) + bottom * yWeight;
}

function similarityTransform(source: number[][]): number[] {
  const destination = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
  ];
  const sourceMean = source.reduce(
    (sum, point) => [sum[0] + point[0] / 5, sum[1] + point[1] / 5],
    [0, 0],
  );
  const destinationMean = destination.reduce(
    (sum, point) => [sum[0] + point[0] / 5, sum[1] + point[1] / 5],
    [0, 0],
  );
  let numerator = 0;
  let denominator = 0;
  let cross = 0;
  for (let index = 0; index < 5; index += 1) {
    const sx = source[index][0] - sourceMean[0];
    const sy = source[index][1] - sourceMean[1];
    const dx = destination[index][0] - destinationMean[0];
    const dy = destination[index][1] - destinationMean[1];
    numerator += sx * dx + sy * dy;
    cross += sy * dx - sx * dy;
    denominator += sx * sx + sy * sy;
  }
  const a = denominator ? numerator / denominator : 1;
  const b = denominator ? cross / denominator : 0;
  return [
    a,
    b,
    destinationMean[0] - a * sourceMean[0] - b * sourceMean[1],
    -b,
    a,
    destinationMean[1] + b * sourceMean[0] - a * sourceMean[1],
  ];
}

function recognitionInput(image: RawImage, landmarks: number[][]): Float32Array {
  const transform = similarityTransform(landmarks);
  const output = new Float32Array(3 * 112 * 112);
  const channelSize = 112 * 112;
  const determinant = transform[0] * transform[4] - transform[1] * transform[3];
  const inverse = [
    transform[4] / determinant,
    -transform[1] / determinant,
    -transform[3] / determinant,
    transform[0] / determinant,
  ];
  for (let y = 0; y < 112; y += 1) {
    for (let x = 0; x < 112; x += 1) {
      const sourceX =
        inverse[0] * (x - transform[2]) + inverse[1] * (y - transform[5]);
      const sourceY =
        inverse[2] * (x - transform[2]) + inverse[3] * (y - transform[5]);
      const index = y * 112 + x;
      output[index] = (bilinearPixel(image, sourceX, sourceY, 0) - 127.5) / 127.5;
      output[channelSize + index] =
        (bilinearPixel(image, sourceX, sourceY, 1) - 127.5) / 127.5;
      output[2 * channelSize + index] =
        (bilinearPixel(image, sourceX, sourceY, 2) - 127.5) / 127.5;
    }
  }
  return output;
}

function nms(faces: FaceDetection[], threshold = 0.4): FaceDetection[] {
  const sorted = [...faces].sort((left, right) => right.score - left.score);
  const kept: FaceDetection[] = [];
  while (sorted.length) {
    const current = sorted.shift();
    if (!current) break;
    kept.push(current);
    for (let index = sorted.length - 1; index >= 0; index -= 1) {
      const [ax1, ay1, ax2, ay2] = current.box;
      const [bx1, by1, bx2, by2] = sorted[index].box;
      const width = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
      const height = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
      const intersection = width * height;
      const currentArea = Math.max(0, ax2 - ax1) * Math.max(0, ay2 - ay1);
      const otherArea = Math.max(0, bx2 - bx1) * Math.max(0, by2 - by1);
      const union = currentArea + otherArea - intersection;
      if (union > 0 && intersection / union > threshold) sorted.splice(index, 1);
    }
  }
  return kept;
}

async function loadSessions(): Promise<
  [InferenceSession, InferenceSession, InferenceSession]
> {
  if (detectorSession && recognitionSession && landmarkSession) {
    return [detectorSession, recognitionSession, landmarkSession];
  }
  const { InferenceSession: RuntimeInferenceSession } = await getOrtModule();
  const attempts: Array<{
    name: string;
    options: InferenceSession.SessionOptions;
  }> = Platform.OS === 'android'
    ? [
        {
          name: 'NNAPI with CPU fallback',
          options: {
            graphOptimizationLevel: 'all',
            intraOpNumThreads: 4,
            interOpNumThreads: 2,
            executionProviders: [
              { name: 'nnapi', useFP16: false, useNCHW: true },
              { name: 'cpu', useArena: true },
            ],
          },
        },
        {
          name: 'optimized CPU',
          options: {
            graphOptimizationLevel: 'all',
            intraOpNumThreads: 4,
            interOpNumThreads: 2,
            executionProviders: [
              { name: 'xnnpack' },
              { name: 'cpu', useArena: true },
            ],
          },
        },
      ]
    : [
        {
          name: 'CPU',
          options: {
            graphOptimizationLevel: 'all',
            intraOpNumThreads: 4,
            executionProviders: [{ name: 'cpu', useArena: true }],
          },
        },
      ];

  let lastError: unknown;
  for (const attempt of attempts) {
    let detector: InferenceSession | null = null;
    let recognition: InferenceSession | null = null;
    let landmark: InferenceSession | null = null;
    try {
      detector = await RuntimeInferenceSession.create(
        new File(MODEL_DIRECTORY, 'det_10g.onnx').uri,
        attempt.options,
      );
      recognition = await RuntimeInferenceSession.create(
        new File(MODEL_DIRECTORY, 'w600k_r50.onnx').uri,
        attempt.options,
      );
      landmark = await RuntimeInferenceSession.create(
        new File(MODEL_DIRECTORY, '2d106det.onnx').uri,
        attempt.options,
      );
      detectorSession = detector;
      recognitionSession = recognition;
      landmarkSession = landmark;
      console.info(`QuackSort inference provider: ${attempt.name}`);
      break;
    } catch (error) {
      lastError = error;
      detector?.release();
      recognition?.release();
      landmark?.release();
      console.warn(`Could not initialize ${attempt.name}`, error);
    }
  }
  if (!detectorSession || !recognitionSession || !landmarkSession) {
    throw lastError instanceof Error
      ? lastError
      : new Error('Could not initialize on-device inference.');
  }
  return [detectorSession, recognitionSession, landmarkSession];
}

async function createFaceThumbnail(
  image: RawImage,
  face: FaceDetection,
  photoId: string,
  faceIndex: number,
): Promise<{ uri: string; sharpness: number } | undefined> {
  const width = face.box[2] - face.box[0];
  const height = face.box[3] - face.box[1];
  const side = Math.round(Math.max(width, height) * 1.5);
  const centerX = (face.box[0] + face.box[2]) / 2;
  const centerY = (face.box[1] + face.box[3]) / 2;
  if (side <= 0) return undefined;
  const left = Math.round(centerX - side / 2);
  const top = Math.round(centerY - side / 2);
  const rgba = new Uint8Array(112 * 112 * 4);
  const replicate = (value: number, maximum: number) =>
    Math.max(0, Math.min(maximum - 1, value));
  for (let y = 0; y < 112; y += 1) {
    const sourceY = replicate(
      Math.round(top + ((y + 0.5) * side) / 112),
      image.height,
    );
    for (let x = 0; x < 112; x += 1) {
      const sourceX = replicate(
        Math.round(left + ((x + 0.5) * side) / 112),
        image.width,
      );
      const source = (sourceY * image.width + sourceX) * 4;
      const target = (y * 112 + x) * 4;
      rgba[target] = image.rgba[source];
      rgba[target + 1] = image.rgba[source + 1];
      rgba[target + 2] = image.rgba[source + 2];
      rgba[target + 3] = 255;
    }
  }
  const encoded = jpegCodec.encode({ data: rgba, width: 112, height: 112 }, 82);
  const directory = new Directory(Paths.document, 'quacksort-gallery', 'face-thumbnails');
  directory.create({ idempotent: true, intermediates: true });
  const target = new File(directory, `${photoId}-${faceIndex}.jpg`);
  await target.write(new Uint8Array(encoded.data));
  const grayscale = new Uint8Array(112 * 112);
  for (let pixel = 0; pixel < grayscale.length; pixel += 1) {
    grayscale[pixel] = Math.round(
      rgba[pixel * 4] * 0.299 +
      rgba[pixel * 4 + 1] * 0.587 +
      rgba[pixel * 4 + 2] * 0.114,
    );
  }
  let laplacianSum = 0;
  let laplacianSquares = 0;
  let laplacianCount = 0;
  for (let y = 1; y < 111; y += 1) {
    for (let x = 1; x < 111; x += 1) {
      const center = grayscale[y * 112 + x];
      const laplacian =
        grayscale[(y - 1) * 112 + x] +
        grayscale[(y + 1) * 112 + x] +
        grayscale[y * 112 + x - 1] +
        grayscale[y * 112 + x + 1] -
        4 * center;
      laplacianSum += laplacian;
      laplacianSquares += laplacian * laplacian;
      laplacianCount += 1;
    }
  }
  const variance =
    laplacianCount > 0
      ? laplacianSquares / laplacianCount -
        (laplacianSum / laplacianCount) ** 2
      : 0;
  return {
    uri: target.uri,
    sharpness: Math.max(0, Math.min(1, (variance - 40) / 210)),
  };
}

function poseScore(landmarks: number[][]): number {
  if (landmarks.length !== 5) return 0.5;
  const [leftEye, rightEye, nose, leftMouth, rightMouth] = landmarks;
  const eyeMidX = (leftEye[0] + rightEye[0]) / 2;
  const eyeDistance =
    Math.hypot(rightEye[0] - leftEye[0], rightEye[1] - leftEye[1]) + 1e-6;
  const noseOffset = Math.abs(nose[0] - eyeMidX) / eyeDistance;
  const mouthSymmetry =
    Math.abs(
      (nose[0] - leftMouth[0]) -
      (rightMouth[0] - nose[0]),
    ) / eyeDistance;
  return Math.max(
    0,
    Math.min(1, 1 - 0.9 * noseOffset - 0.6 * mouthSymmetry),
  );
}

async function landmarkMetrics(
  image: RawImage,
  face: FaceDetection,
  session: InferenceSession,
): Promise<{ eye: number; minimumEar: number } | null> {
  const { Tensor } = await getOrtModule();
  const width = face.box[2] - face.box[0];
  const height = face.box[3] - face.box[1];
  const centerX = (face.box[0] + face.box[2]) / 2;
  const centerY = (face.box[1] + face.box[3]) / 2;
  const scale = 192 / (Math.max(width, height) * 1.5);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const input = new Float32Array(3 * 192 * 192);
  const channelSize = 192 * 192;
  for (let y = 0; y < 192; y += 1) {
    for (let x = 0; x < 192; x += 1) {
      const sourceX = (x - 96) / scale + centerX;
      const sourceY = (y - 96) / scale + centerY;
      const pixel = y * 192 + x;
      if (
        sourceX < 0 ||
        sourceY < 0 ||
        sourceX >= image.width ||
        sourceY >= image.height
      ) {
        input[pixel] = -127.5 / 128;
        input[channelSize + pixel] = -127.5 / 128;
        input[2 * channelSize + pixel] = -127.5 / 128;
        continue;
      }
      const px = Math.round(sourceX);
      const py = Math.round(sourceY);
      const source = (py * image.width + px) * 4;
      input[pixel] = (image.rgba[source] - 127.5) / 128;
      input[channelSize + pixel] = (image.rgba[source + 1] - 127.5) / 128;
      input[2 * channelSize + pixel] =
        (image.rgba[source + 2] - 127.5) / 128;
    }
  }
  const tensor = new Tensor('float32', input, [1, 3, 192, 192]);
  const result = await session.run(
    { [session.inputNames[0]]: tensor },
    session.outputNames,
  );
  const values = Array.from(
    (result[session.outputNames[0]] as OrtTensor).data as Float32Array,
  );
  if (values.length < 212) return null;
  const points = Array.from({ length: 106 }, (_, index) => [
    (values[index * 2] + 1) * 96,
    (values[index * 2 + 1] + 1) * 96,
  ]);
  const distance = (first: number, second: number) =>
    Math.hypot(
      points[first][0] - points[second][0],
      points[first][1] - points[second][1],
    );
  const leftWidth = Math.max(distance(35, 39), 1e-6);
  const rightWidth = Math.max(distance(89, 93), 1e-6);
  const leftEar =
    (distance(41, 36) + distance(40, 33) + distance(42, 37)) /
    3 /
    leftWidth;
  const rightEar =
    (distance(95, 90) + distance(94, 87) + distance(96, 91)) /
    3 /
    rightWidth;
  const minimumEar = Math.min(leftEar, rightEar);
  return {
    eye: Math.max(0, Math.min(1, (minimumEar - 0.18) / 0.16)),
    minimumEar,
  };
}

async function detectFaces(image: RawImage, session: InferenceSession): Promise<{
  faces: FaceDetection[];
  inputWidth: number;
  inputHeight: number;
}> {
  const { Tensor } = await getOrtModule();
  const paddedWidth = 640;
  const paddedHeight = 640;
  const input = new Tensor('float32', letterboxToNchw(image), [
    1,
    3,
    paddedHeight,
    paddedWidth,
  ]);
  const result = await session.run({ [session.inputNames[0]]: input }, session.outputNames);
  const scores = session.outputNames.slice(0, 3).map(
    (name) => (result[name] as OrtTensor).data as Float32Array,
  );
  const boxes = session.outputNames.slice(3, 6).map(
    (name) => (result[name] as OrtTensor).data as Float32Array,
  );
  const landmarks = session.outputNames.slice(6, 9).map(
    (name) => (result[name] as OrtTensor).data as Float32Array,
  );
  const faces: FaceDetection[] = [];
  const strides = [8, 16, 32];
  for (let level = 0; level < 3; level += 1) {
    const stride = strides[level];
    const height = paddedHeight / stride;
    const width = paddedWidth / stride;
    const scoreData = scores[level];
    const boxData = boxes[level];
    const landmarkData = landmarks[level];
    for (let index = 0; index < scoreData.length; index += 1) {
      if (scoreData[index] < 0.5) continue;
      const gridIndex = Math.floor(index / 2);
      const gridY = Math.floor(gridIndex / width);
      const gridX = gridIndex - gridY * width;
      const centerX = gridX * stride;
      const centerY = gridY * stride;
      const boxOffset = index * 4;
      const landmarkOffset = index * 10;
      const faceBox: [number, number, number, number] = [
        centerX - boxData[boxOffset] * stride,
        centerY - boxData[boxOffset + 1] * stride,
        centerX + boxData[boxOffset + 2] * stride,
        centerY + boxData[boxOffset + 3] * stride,
      ];
      const faceLandmarks: number[][] = [];
      for (let point = 0; point < 5; point += 1) {
        faceLandmarks.push([
          centerX + landmarkData[landmarkOffset + point * 2] * stride,
          centerY + landmarkData[landmarkOffset + point * 2 + 1] * stride,
        ]);
      }

      if (faceBox[2] > faceBox[0] && faceBox[3] > faceBox[1]) {
        faces.push({ box: faceBox, score: scoreData[index], landmarks: faceLandmarks });
      }
    }
  }
  return { faces: nms(faces).slice(0, 30), inputWidth: paddedWidth, inputHeight: paddedHeight };
}

async function recognizeFace(
  detectorImage: RawImage,
  landmarks: number[][],
  session: InferenceSession,
): Promise<number[]> {
  const { Tensor } = await getOrtModule();
  const input = new Tensor('float32', recognitionInput(detectorImage, landmarks), [
    1,
    3,
    112,
    112,
  ]);
  const result = await session.run({ [session.inputNames[0]]: input }, session.outputNames);
  const values = Array.from((result[session.outputNames[0]] as OrtTensor).data as Float32Array);
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  return norm ? values.map((value) => value / norm) : values;
}

export function recalculateLocalCentroids(
  facesByPhoto: LocalSortState['facesByPhoto'],
): Record<string, number[]> {
  const groups = new Map<number, number[][]>();
  Object.values(facesByPhoto).forEach((faces) => {
    faces.forEach(({ embedding, cluster }) => {
      if (cluster < 0) return;
      if (!groups.has(cluster)) groups.set(cluster, []);
      groups.get(cluster)?.push(embedding);
    });
  });
  return Object.fromEntries(
    [...groups].map(([cluster, embeddings]) => {
      const centroid = Array.from({ length: embeddings[0].length }, (_, dimension) =>
        embeddings.reduce((sum, embedding) => sum + embedding[dimension], 0) / embeddings.length,
      );
      const norm = Math.sqrt(centroid.reduce((sum, value) => sum + value * value, 0));
      return [String(cluster), centroid.map((value) => value / norm)];
    }),
  );
}

export function localClusterConfidence(
  facesByPhoto: LocalSortState['facesByPhoto'],
  clusterId: number,
): number {
  const centroids = recalculateLocalCentroids(facesByPhoto);
  const centroid = centroids[String(clusterId)];
  if (!centroid) return 0;
  const matching = Object.values(facesByPhoto)
    .flat()
    .filter((face) => face.cluster === clusterId);
  if (!matching.length) return 0;
  const average = matching.reduce(
    (sum, face) => sum + cosine(face.embedding, centroid),
    0,
  ) / matching.length;
  return Math.round(Math.max(0, Math.min(100, average * 100)));
}

export function localClusterAvatar(
  facesByPhoto: LocalSortState['facesByPhoto'],
  clusterId: number,
): string | undefined {
  const faces = Object.values(facesByPhoto)
    .flat()
    .filter((face) => face.cluster === clusterId && face.thumbnailUri);
  if (!faces.length) return undefined;
  const centroid = normalizedCentroidForFaces(faces.map((face) => face.embedding));
  const ranked = faces
    .map((face) => {
      const metrics = face.avatarMetrics;
      const centroidScore = centroid.length
        ? Math.max(0, Math.min(1, (cosine(face.embedding, centroid) + 1) / 2))
        : 0.5;
      const total =
        0.22 * (metrics?.pose ?? 0.5) +
        0.22 * (metrics?.eye ?? 0) +
        0.17 * (metrics?.sharpness ?? 0) +
        0.15 * centroidScore +
        0.09 * (metrics?.confidence ?? face.score ?? 0) +
        0.08 * (metrics?.size ?? 0) +
        0.07 * (metrics?.border ?? 0);
      return {
        face,
        total,
        centroid: centroidScore,
        eligible:
          metrics?.minimumEar !== null &&
          metrics?.minimumEar !== undefined &&
          metrics.minimumEar >= 0.22 &&
          metrics.pose >= 0.65,
      };
    });
  const eligible = ranked.filter((candidate) => candidate.eligible);
  const candidates = eligible.length ? eligible : ranked;
  candidates.sort(
    (left, right) =>
      right.total - left.total ||
      right.centroid - left.centroid ||
      (right.face.area || 0) - (left.face.area || 0),
  );
  return candidates[0]?.face.thumbnailUri;
}

function normalizedCentroidForFaces(embeddings: number[][]): number[] {
  if (!embeddings.length) return [];
  const centroid = Array.from({ length: embeddings[0].length }, (_, dimension) =>
    embeddings.reduce((sum, embedding) => sum + embedding[dimension], 0) /
    embeddings.length,
  );
  const norm = Math.sqrt(centroid.reduce((sum, value) => sum + value * value, 0));
  return norm ? centroid.map((value) => value / norm) : centroid;
}

function qualityScore(image: RawImage, faces: FaceDetection[]): number {
  let luminanceSum = 0;
  let luminanceSquared = 0;
  let exposurePenalty = 0;
  const sampleCount = Math.max(1, Math.floor(image.width * image.height / 4));
  for (let index = 0; index < sampleCount; index += 1) {
    const pixel = Math.floor(index * image.width * image.height / sampleCount);
    const rgba = pixel * 4;
    const luminance =
      image.rgba[rgba] * 0.299 +
      image.rgba[rgba + 1] * 0.587 +
      image.rgba[rgba + 2] * 0.114;
    luminanceSum += luminance / 255;
    luminanceSquared += (luminance / 255) ** 2;
    if (luminance < 18 || luminance > 242) exposurePenalty += 1 / sampleCount;
  }
  const mean = luminanceSum / sampleCount;
  const contrast = Math.sqrt(Math.max(0, luminanceSquared / sampleCount - mean * mean));
  const exposure = Math.max(0, 1 - Math.abs(mean - 0.52) * 2 - exposurePenalty);
  const faceQuality = faces.length
    ? Math.min(1, faces.reduce((sum, face) => sum + face.score, 0) / faces.length)
    : 0;
  return Math.max(0, Math.min(1, faceQuality * 0.35 + contrast * 2.5 * 0.35 + exposure * 0.3));
}

export function sortingResourcesReady(): boolean {
  if (Platform.OS === 'web') return false;
  return MODEL_STATUS_FILE.exists && MODEL_NAMES.every((name) =>
    new File(MODEL_DIRECTORY, name).exists,
  );
}

export async function downloadSortingResources(
  onProgress: (percent: number, phase: string) => void,
): Promise<void> {
  if (Platform.OS === 'web') throw new Error('Offline model inference is Android-only.');
  const storageNeeded = 900_000_000;
  if (Paths.availableDiskSpace < storageNeeded) {
    throw new Error(
      `This research model needs about 900 MB temporarily. Free some device storage and retry.`,
    );
  }
  MODEL_DIRECTORY.create({ idempotent: true, intermediates: true });
  const archive = new File(Paths.cache, 'quacksort-buffalo_l.zip');
  if (archive.exists) archive.delete();
  onProgress(0, 'Downloading research model');
  const task = new DownloadTask(MODEL_URL, archive, {
    onProgress: ({ bytesWritten, totalBytes }) => {
      if (totalBytes > 0) onProgress(Math.round((bytesWritten / totalBytes) * 80), 'Downloading sorting model');
    },
  });
  const downloaded = await task.downloadAsync();
  if (!downloaded || !downloaded.size || downloaded.size !== MODEL_ZIP_SIZE) {
    throw new Error('The model archive was incomplete. Please retry on a stable connection.');
  }
  onProgress(82, 'Verifying model integrity');
  const downloadedHash = await sha256File(downloaded.uri);
  if (downloadedHash !== MODEL_ZIP_SHA256) {
    downloaded.delete();
    throw new Error('The model download did not pass SHA-256 verification. Please retry.');
  }
  const extraction = new Directory(Paths.cache, 'quacksort-model-extract');
  if (extraction.exists) extraction.delete();
  extraction.create({ intermediates: true });
  const { subscribe, unzip } = await import('react-native-zip-archive');
  const subscription = subscribe(({ progress }) => {
    onProgress(Math.round(80 + progress * 0.18), 'Installing model files');
  });
  try {
    await unzip(archive.uri, extraction.uri);
  } finally {
    subscription.remove();
  }
  const pending = [...MODEL_NAMES];
  const copiedMetadata = new Set<string>();
  const visit = async (directory: Directory): Promise<void> => {
    for (const entry of directory.list()) {
      if (entry instanceof Directory) {
        await visit(entry);
      } else if (pending.includes(entry.name as (typeof MODEL_NAMES)[number])) {
        await entry.copy(new File(MODEL_DIRECTORY, entry.name), { overwrite: true });
        pending.splice(pending.indexOf(entry.name as (typeof MODEL_NAMES)[number]), 1);
      } else if (MODEL_METADATA_NAMES.includes(entry.name as (typeof MODEL_METADATA_NAMES)[number])) {
        await entry.copy(new File(MODEL_DIRECTORY, entry.name), { overwrite: true });
        copiedMetadata.add(entry.name);
      }
    }
  };
  await visit(extraction);
  if (pending.length) throw new Error(`Downloaded model pack is incomplete: ${pending.join(', ')}`);
  await MODEL_STATUS_FILE.write(
    JSON.stringify({
      model: 'buffalo_l',
      license: 'non-commercial research demo only',
      source: MODEL_URL,
      metadata: [...copiedMetadata],
      installedAt: new Date().toISOString(),
      sha256: MODEL_ZIP_SHA256,
      modelVersion: MODEL_VERSION,
    }),
  );
  extraction.delete();
  archive.delete();
  onProgress(100, 'Sorting model ready');
}

export type LocalSortControl = {
  paused: boolean;
  cancelled: boolean;
};

export type LocalSortResult = {
  photos: ApiPhoto[];
  sortState: LocalSortState;
};

export class LocalSortCancelledError extends Error {
  constructor(public readonly partialResult: LocalSortResult) {
    super('Sorting was cancelled.');
    this.name = 'LocalSortCancelledError';
  }
}

export async function sortPhotosOnDevice(
  photos: ApiPhoto[],
  previousState: LocalSortState,
  onProgress: (percent: number, message: string) => void,
  onCheckpoint?: (photos: ApiPhoto[], sortState: LocalSortState) => void,
  control: LocalSortControl = { paused: false, cancelled: false },
  enrollments: EventEnrollment[] = [],
): Promise<LocalSortResult> {
  if (!sortingResourcesReady()) throw new Error('Download the sorting model first.');
  const needsFreshEmbeddings = previousState.modelVersion !== MODEL_VERSION;
  const pending = photos.filter(
    (photo) =>
      photo.id.startsWith('device-') &&
      (photo.status !== 'done' || needsFreshEmbeddings),
  );
  if (!pending.length) {
    const identity = matchEnrollments(previousState, enrollments);
    onProgress(100, 'Everything is already sorted');
    return {
      photos,
      sortState: {
        ...previousState,
        identityMatches: identity.matches,
        identitySuggestions: identity.suggestions,
        identityCorrections: identity.corrections,
      },
    };
  }
  const [detector, recognition, landmark] = await loadSessions();
  const observations: FaceObservation[] = [];
  const results = new Map<string, ApiPhoto>();
  let completed = 0;
  const yieldToUI = async () => {
    if (AppState.currentState === 'active') {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  };
  const retainedFaces =
    previousState.modelVersion === MODEL_VERSION
      ? Object.fromEntries(
          Object.entries(previousState.facesByPhoto).filter(([photoId]) =>
            photos.some(
              (photo) =>
                photo.id === photoId &&
                photo.status === 'done' &&
                photo.id.startsWith('device-'),
            ),
          ),
        )
      : {};
  let incrementalClusterId =
    previousState.modelVersion === MODEL_VERSION ? previousState.nextClusterId : 0;
  function finalizeResults(): LocalSortResult {
    const nextClusterId = assignStableClusters(
      observations,
      previousState.modelVersion === MODEL_VERSION ? previousState.centroids : {},
      previousState.modelVersion === MODEL_VERSION ? previousState.nextClusterId : 0,
    );
    for (const photoId of results.keys()) {
      if (results.get(photoId)?.status === 'failed') continue;
      const photoObservations = observations.filter((item) => item.photoId === photoId);
      const personIds = [
        ...new Set(photoObservations.map((item) => item.cluster).filter((cluster) => cluster >= 0)),
      ];
      results.set(photoId, {
        ...results.get(photoId)!,
        person_ids: personIds,
        status: 'done',
      });
      retainedFaces[photoId] = photoObservations.map((item) => ({
        embedding: item.embedding,
        cluster: item.cluster,
        thumbnailUri: item.thumbnailUri,
        score: item.score,
        area: item.area,
        avatarMetrics: item.avatarMetrics,
      }));
    }
    const result: LocalSortResult = {
      photos: photos.map((photo) => results.get(photo.id) || photo),
      sortState: {
        modelVersion: MODEL_VERSION,
        facesByPhoto: retainedFaces,
        centroids: recalculateLocalCentroids(retainedFaces),
        nextClusterId,
        identityMatches: previousState.identityMatches || {},
        identitySuggestions: previousState.identitySuggestions || [],
        identityCorrections: previousState.identityCorrections || [],
      },
    };
    const identity = matchEnrollments(result.sortState, enrollments);
    result.sortState = {
      ...result.sortState,
      identityMatches: identity.matches,
      identitySuggestions: identity.suggestions,
      identityCorrections: identity.corrections,
    };
    return result;
  }
  const waitForControl = async () => {
    while (control.paused && !control.cancelled) {
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    if (control.cancelled) throw new LocalSortCancelledError(finalizeResults());
  };

  for (const photo of pending) {
    await waitForControl();
    try {
      const sourceUri = await resolvePhotoSourceUri(photo);
      const baseProgress = (completed / pending.length) * 80;
      onProgress(Math.floor(baseProgress), `Reading ${photo.original_name}`);
      await yieldToUI();
      await waitForControl();
      const decoded = await Promise.race([
        decodeImage(sourceUri, 640),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('Photo decoding timed out')),
            PHOTO_TIMEOUT_MS,
          ),
        ),
      ]);
      onProgress(Math.floor(baseProgress + 80 / pending.length * 0.2), `Detecting faces in ${photo.original_name}`);
      await yieldToUI();
      await waitForControl();
      const detectorImage: RawImage = {
        rgba: new Uint8Array(640 * 640 * 4),
        width: 640,
        height: 640,
      };
      const sourceRowBytes = decoded.image.width * 4;
      for (let y = 0; y < decoded.image.height; y += 1) {
        detectorImage.rgba.set(
          decoded.image.rgba.subarray(y * sourceRowBytes, (y + 1) * sourceRowBytes),
          y * detectorImage.width * 4,
        );
      }
      const detection = await Promise.race([
        detectFaces(detectorImage, detector),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('Face detection timed out')),
            PHOTO_TIMEOUT_MS,
          ),
        ),
      ]);
      const photoObservations: FaceObservation[] = [];
      for (const [faceIndex, face] of detection.faces.entries()) {
        await waitForControl();
        onProgress(
          Math.floor(baseProgress + 80 / pending.length * (0.25 + (faceIndex / Math.max(1, detection.faces.length)) * 0.65)),
          `Matching face ${faceIndex + 1}/${detection.faces.length}`,
        );
        await yieldToUI();
        const landmarks = face.landmarks.map(([x, y]) => [x, y]);
        const embedding = await Promise.race([
          recognizeFace(detectorImage, landmarks, recognition),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error('Face matching timed out')),
              PHOTO_TIMEOUT_MS,
            ),
          ),
        ]);
        await waitForControl();
        onProgress(
          Math.floor(baseProgress + 80 / pending.length * (0.9)),
          `Choosing the best avatar for face ${faceIndex + 1}/${detection.faces.length}`,
        );
        let landmarks106: { eye: number; minimumEar: number } | null = null;
        try {
          landmarks106 = await Promise.race([
            landmarkMetrics(detectorImage, face, landmark),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error('Avatar landmark analysis timed out')),
                PHOTO_TIMEOUT_MS,
              ),
            ),
          ]);
        } catch (error) {
          console.warn(
            `Could not run 106-point avatar analysis for ${photo.original_name}`,
            error,
          );
        }
        const thumbnail = await createFaceThumbnail(
          decoded.image,
          face,
          photo.id,
          faceIndex,
        );
        const faceWidth = face.box[2] - face.box[0];
        const faceHeight = face.box[3] - face.box[1];
        const borderTouches =
          Number(face.box[0] <= 3) +
          Number(face.box[1] <= 3) +
          Number(face.box[2] >= decoded.image.width - 3) +
          Number(face.box[3] >= decoded.image.height - 3);
        photoObservations.push({
          photoId: photo.id,
          embedding,
          cluster: -1,
          score: face.score,
          area:
            (face.box[2] - face.box[0]) *
            (face.box[3] - face.box[1]),
          thumbnailUri: thumbnail?.uri,
          avatarMetrics: {
            pose: poseScore(landmarks),
            eye: landmarks106?.eye || 0,
            sharpness: thumbnail?.sharpness || 0,
            confidence: Math.max(0, Math.min(1, face.score)),
            size: Math.max(
              0,
              Math.min(1, Math.min(faceWidth, faceHeight) / 224),
            ),
            border: 1 - borderTouches / 4,
            minimumEar: landmarks106?.minimumEar ?? null,
          },
        });
      }
      observations.push(...photoObservations);
      results.set(photo.id, {
        ...photo,
        face_count: photoObservations.length,
        raw_quality: { ...photo.raw_quality, total_score: qualityScore(decoded.image, detection.faces) },
      });
      retainedFaces[photo.id] = photoObservations.map((item) => ({
        embedding: item.embedding,
        cluster: item.cluster,
        thumbnailUri: item.thumbnailUri,
        score: item.score,
        area: item.area,
        avatarMetrics: item.avatarMetrics,
      }));
    } catch (error) {
      if (error instanceof LocalSortCancelledError) throw error;
      results.set(photo.id, { ...photo, status: 'failed' });
      console.error(`Could not analyze ${photo.original_name}`, error);
    }
    completed += 1;
    onProgress(Math.round((completed / pending.length) * 80), `${completed}/${pending.length} photos analyzed`);
    if (onCheckpoint && completed % 3 === 0) {
      const checkpointPhotos = photos.map((photo) => results.get(photo.id) || photo);
      onCheckpoint(checkpointPhotos, {
        ...previousState,
        modelVersion: MODEL_VERSION,
        facesByPhoto: retainedFaces,
        centroids: recalculateLocalCentroids(retainedFaces),
        nextClusterId: incrementalClusterId,
      });
    }
    await waitForControl();
    await yieldToUI();
  }
  await waitForControl();
  onProgress(92, 'Building personal galleries');
  return finalizeResults();
}
