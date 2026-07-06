const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src');
const buildDir = path.join(root, 'src_obf');
const pkgPath = path.join(root, 'package.json');

function rmDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true });
}

function cpDir(src, dest) {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) cpDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

// 1. Clean and copy source
rmDir(buildDir);
cpDir(srcDir, buildDir);

// 2. Obfuscate all .js files in buildDir
const JavaScriptObfuscator = require('javascript-obfuscator');
const files = fs.readdirSync(buildDir).filter(f => f.endsWith('.js'));
for (const file of files) {
  const filePath = path.join(buildDir, file);
  const code = fs.readFileSync(filePath, 'utf-8');
  const obfCode = JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.75,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 0.4,
    numbersToExpressions: true,
    simplify: false,
    shuffleStringArray: true,
    splitStrings: true,
    stringArray: true,
    stringArrayThreshold: 0.75,
  }).getObfuscatedCode();
  fs.writeFileSync(filePath, obfCode, 'utf-8');
  console.log(`  Obfuscated: ${file}`);
}

// 3. Update package.json: main + files to point to buildDir
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
const origMain = pkg.main;
const origFiles = pkg.build.files;
pkg.main = 'src_obf/main.js';
pkg.build.files = ['src_obf/**/*', 'assets/**/*', 'package.json'];
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), 'utf-8');

// 4. Run electron-builder
const targets = process.argv.slice(2).join(' ') || '--win';
console.log(`\nBuilding for: ${targets}`);
try {
  execSync(`npx electron-builder ${targets}`, { cwd: root, stdio: 'inherit' });
} finally {
  // 5. Restore package.json
  pkg.main = origMain;
  pkg.build.files = origFiles;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), 'utf-8');
  // 6. Clean up buildDir
  rmDir(buildDir);
  console.log('\nCleanup done. Build complete.');
}
