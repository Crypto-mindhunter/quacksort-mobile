module.exports = {
  dependencies: {
    'quacksort-file-hash': {
      root: './modules/quacksort-file-hash',
      platforms: {
        android: {
          sourceDir: './android',
          packageImportPath: 'import com.quacksort.filehash.FileHashPackage;',
          packageInstance: 'new FileHashPackage()',
        },
      },
    },
    'onnxruntime-react-native': {
      root: './node_modules/onnxruntime-react-native',
      platforms: {
        android: {
          sourceDir: './android',
          packageImportPath:
            'import ai.onnxruntime.reactnative.OnnxruntimePackage;',
          packageInstance: 'new OnnxruntimePackage()',
        },
      },
    },
  },
};
