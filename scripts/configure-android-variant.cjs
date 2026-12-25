const fs = require('fs');
const path = require('path');

const variant = process.env.EXPO_PUBLIC_APP_VARIANT === 'lab' ? 'lab' : 'stable';
const buildId = Number.parseInt(process.env.EXPO_PUBLIC_BUILD_ID || '0', 10);
const appConfig = require(path.join(process.cwd(), 'app.json'));
const stableVersionCode = appConfig.expo.android.versionCode;
const applicationId =
  variant === 'lab' ? 'com.quacksort.mobile.lab' : 'com.quacksort.mobile';
const applicationName = variant === 'lab' ? 'QuackSort Lab' : 'QuackSort';
const gradlePath = path.join('android', 'app', 'build.gradle');
const stringsPath = path.join(
  'android',
  'app',
  'src',
  'main',
  'res',
  'values',
  'strings.xml',
);

let gradle = fs.readFileSync(gradlePath, 'utf8');
gradle = gradle.replace(
  /applicationId ['"][^'"]+['"]/,
  `applicationId '${applicationId}'`,
);
if (variant === 'lab') {
  if (!Number.isInteger(buildId) || buildId < 1) {
    throw new Error('EXPO_PUBLIC_BUILD_ID must be a positive integer for Lab builds.');
  }
  gradle = gradle.replace(
    /versionCode \d+/,
    `versionCode ${100_000 + buildId}`,
  );
} else {
  gradle = gradle.replace(
    /versionCode \d+/,
    `versionCode ${stableVersionCode}`,
  );
}
fs.writeFileSync(gradlePath, gradle);

let strings = fs.readFileSync(stringsPath, 'utf8');
strings = strings.replace(
  /<string name="app_name">.*?<\/string>/,
  `<string name="app_name">${applicationName}</string>`,
);
fs.writeFileSync(stringsPath, strings);

console.log(
  `Configured ${applicationName} (${applicationId}) for ${variant} build${buildId ? ` ${buildId}` : ''}.`,
);
