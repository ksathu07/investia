/**
 * Icon generation script for INVESTIA mobile app.
 * 
 * This script generates the required icon sizes for iOS and Android.
 * Run with: node scripts/generate-icons.js
 * 
 * Requires: npm install sharp
 */

const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

// Source SVG - INVESTIO logo as a simple geometric design
const sourceSvg = `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:#00B8D4;stop-opacity:1" />
      <stop offset="100%" style="stop-color:#0077B6;stop-opacity:1" />
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" rx="180" fill="url(#grad)"/>
  <text x="512" y="580" font-family="system-ui, sans-serif" font-size="280" font-weight="700" fill="white" text-anchor="middle" dominant-baseline="middle">IV</text>
</svg>
`;

// Icon sizes for different platforms
const iosSizes = [
  { name: 'Icon-20@2x', size: 40 },
  { name: 'Icon-20@3x', size: 60 },
  { name: 'Icon-29@2x', size: 58 },
  { name: 'Icon-29@3x', size: 87 },
  { name: 'Icon-40@2x', size: 80 },
  { name: 'Icon-40@3x', size: 120 },
  { name: 'Icon-60@2x', size: 120 },
  { name: 'Icon-60@3x', size: 180 },
  { name: 'Icon-76@1x', size: 76 },
  { name: 'Icon-76@2x', size: 152 },
  { name: 'Icon-83.5@2x', size: 167 },
  { name: 'Icon-1024@1x', size: 1024 }, // App Store
];

const androidSizes = [
  { folder: 'mipmap-mdpi', size: 48 },
  { folder: 'mipmap-hdpi', size: 72 },
  { folder: 'mipmap-xhdpi', size: 96 },
  { folder: 'mipmap-xxhdpi', size: 144 },
  { folder: 'mipmap-xxxhdpi', size: 192 },
];

const androidAdaptiveSizes = [
  { name: 'ic_launcher_foreground', size: 432 },
  { name: 'ic_launcher_background', size: 432 },
];

async function generateIcons() {
  const outDir = 'mobile-assets';
  
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  // Create iOS directory structure
  const iosDir = path.join(outDir, 'ios');
  const androidDir = path.join(outDir, 'android');
  
  fs.mkdirSync(path.join(iosDir, 'AppIcon.appiconset'), { recursive: true });
  fs.mkdirSync(path.join(androidDir, 'mipmap-mdpi'), { recursive: true });
  fs.mkdirSync(path.join(androidDir, 'mipmap-hdpi'), { recursive: true });
  fs.mkdirSync(path.join(androidDir, 'mipmap-xhdpi'), { recursive: true });
  fs.mkdirSync(path.join(androidDir, 'mipmap-xxhdpi'), { recursive: true });
  fs.mkdirSync(path.join(androidDir, 'mipmap-xxhdpi'), { recursive: true });
  fs.mkdirSync(path.join(androidDir, 'mipmap-xxxhdpi'), { recursive: true });

  // Create source SVG buffer
  const svgBuffer = Buffer.from(sourceSvg);

  console.log('Generating iOS icons...');
  for (const { name, size } of iosSizes) {
    await sharp(svgBuffer)
      .resize(size, size)
      .png()
      .toFile(path.join(iosDir, 'AppIcon.appiconset', `${name}.png`));
    console.log(`  Generated ${name}.png (${size}x${size})`);
  }

  console.log('Generating Android icons...');
  for (const { folder, size } of androidSizes) {
    const dir = path.join(androidDir, folder);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(svgBuffer)
      .resize(size, size)
      .png()
      .toFile(path.join(dir, 'ic_launcher.png'));
    console.log(`  Generated ${folder}/ic_launcher.png (${size}x${size})`);
  }

  console.log('Generating Android adaptive icons...');
  const androidDirAdaptive = path.join(androidDir, 'mipmap-anydpi-v26');
  if (!fs.existsSync(androidDirAdaptive)) fs.mkdirSync(androidDirAdaptive, { recursive: true });
  
  for (const { name, size } of androidAdaptiveSizes) {
    await sharp(svgBuffer)
      .resize(size, size)
      .png()
      .toFile(path.join(androidDirAdaptive, `${name}.png`));
    console.log(`  Generated ${name}.png (${size}x${size})`);
  }

  const contentsJson = {
    images: [
      ...iosSizes.map(({ name, size }) => ({
        size: `${size}x${size}`,
        idiom: size >= 1024 ? 'ios-marketing' : 'iphone',
        filename: `${name}.png`,
        scale: name.includes('@3x') ? '3x' : name.includes('@2x') ? '2x' : '1x',
        role: size >= 1024 ? 'ios-marketing' : undefined,
      })),
      {
        size: '1024x1024',
        idiom: 'ios-marketing',
        filename: 'Icon-1024@1x.png',
        scale: '1x',
        role: 'ios-marketing',
      },
    ],
    info: {
      version: 1,
      author: 'xcode',
    },
  };

  fs.writeFileSync(
    path.join(iosDir, 'AppIcon.appiconset', 'Contents.json'),
    JSON.stringify(contentsJson, null, 2)
  );

  console.log('Generated Contents.json for iOS');

  // Generate Android adaptive icon XML
  const foregroundXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground"/>
</adaptive-icon>`;

  const foregroundDir = path.join(androidDir, 'mipmap-anydpi-v26');
  if (!fs.existsSync(foregroundDir)) fs.mkdirSync(foregroundDir, { recursive: true });
  fs.writeFileSync(path.join(foregroundDir, 'ic_launcher.xml'), foregroundXml);

  const valuesDir = path.join(androidDir, 'values');
  if (!fs.existsSync(valuesDir)) fs.mkdirSync(valuesDir, { recursive: true });
  fs.writeFileSync(path.join(valuesDir, 'colors.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0B0D12</color>
</resources>`);

  console.log('All icons generated successfully!');
  console.log(`Output directory: ${path.resolve(outDir)}`);
}

generateIcons().catch(console.error);