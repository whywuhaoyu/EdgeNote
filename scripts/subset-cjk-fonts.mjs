import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';
import fontverter from 'fontverter';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const fontsDir = path.join(rootDir, 'src', 'assets', 'fonts');

const TARGET_FONTS = ['noto-sans-sc.woff2', 'noto-serif-sc.woff2'];

// 补充现代常见但不在 GB2312 一级汉字表中的日常/软件/书卷用字
const EXTRA_COMMON_CHARS =
  '悬笺啰嗯呗咧啥咋咱噢哒嘟嘛嗨嘞喔嘀嘎喵哇咻打卡桌面讯辑码档栏账项历节闰腊廿卅' +
  '庚辛壬癸寅卯辰巳午未申酉戌亥蛰芒暑霜曜禅茗墨韵黛靛赭琥珀琉璃釉瓷宣砚檐窗册卷轴' +
  '签贴钉框链键鼠屏帧噪雾霞岚萤溪松竹梅兰菊樱枫杏荷苔屿岛湾礁潮汐涟漪谧栖憩聆瞥骤瞬眸' +
  '丨丶丿乙亅亠亻勹匕匚匸十卜卩厂厶又口囗土士夂夊夕大女子宀寸小尢尸屮山川工己巾干幺广廴' +
  '①②③④⑤⑥⑦⑧⑨⑩✓✔✕✖✗✘★☆●○◆◇■□▲△▼▽※§¶†‡•‣⁃…—–·「」『』【】《》〈〉（）〔〕〖〗';

function collectCharset() {
  const chars = new Set();

  // 1. ASCII printable
  for (let cp = 0x20; cp <= 0x7e; cp++) {
    chars.add(String.fromCodePoint(cp));
  }

  // 2. GB/T 2312-1980 一级汉字 (3,755 个常用简体汉字)
  const gbDecoder = new TextDecoder('gb18030');
  for (let hi = 0xb0; hi <= 0xd7; hi++) {
    const maxLo = hi === 0xd7 ? 0xf9 : 0xfe;
    for (let lo = 0xa1; lo <= maxLo; lo++) {
      const ch = gbDecoder.decode(new Uint8Array([hi, lo]));
      if (ch && ch !== '\uFFFD') {
        chars.add(ch);
      }
    }
  }

  // 3. 标点、箭头、全角符号与补充常用字
  const ranges = [
    [0x00a0, 0x00ff],
    [0x2000, 0x206f],
    [0x2190, 0x21ff],
    [0x3000, 0x303f],
    [0xfe30, 0xfe4f],
    [0xff00, 0xff65],
  ];
  for (const [start, end] of ranges) {
    for (let cp = start; cp <= end; cp++) {
      chars.add(String.fromCodePoint(cp));
    }
  }
  for (const ch of EXTRA_COMMON_CHARS) {
    chars.add(ch);
  }

  // 4. 扫描项目源码、文档、农历库中实际出现的全部字符，保证零缺字
  const scanDirs = [
    path.join(rootDir, 'src'),
    path.join(rootDir, 'src-tauri', 'src'),
    path.join(rootDir, 'node_modules', 'lunar-javascript'),
  ];
  const scanFiles = [
    path.join(rootDir, 'CHANGELOG.md'),
    path.join(rootDir, 'README.md'),
  ];

  function scanFile(filePath) {
    if (!fs.existsSync(filePath)) return;
    const text = fs.readFileSync(filePath, 'utf8');
    for (const ch of text) {
      if ((ch.codePointAt(0) ?? 0) >= 0x20) {
        chars.add(ch);
      }
    }
  }

  function scanDir(dirPath) {
    if (!fs.existsSync(dirPath)) return;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'assets' || entry.name === 'target') continue;
        scanDir(fullPath);
      } else if (/\.(ts|tsx|css|rs|md|json|js|cjs)$/i.test(entry.name)) {
        scanFile(fullPath);
      }
    }
  }

  for (const dir of scanDirs) scanDir(dir);
  for (const file of scanFiles) scanFile(file);

  return [...chars].sort((a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0)).join('');
}

async function inspectSfntTables(woff2Buf) {
  const sfnt = Buffer.from(await fontverter.convert(woff2Buf, 'truetype'));
  const numTables = sfnt.readUInt16BE(4);
  const tags = [];
  for (let i = 0; i < numTables; i++) {
    const offset = 12 + i * 16;
    tags.push(sfnt.toString('ascii', offset, offset + 4));
  }
  return tags;
}

async function main() {
  const writeMode = process.argv.includes('--write');
  const text = collectCharset();
  console.log(`已收集字符集：${[...text].length} 个唯一字符`);

  let totalOrig = 0;
  let totalSub = 0;

  for (const fontName of TARGET_FONTS) {
    const fontPath = path.join(fontsDir, fontName);
    const origBuf = fs.readFileSync(fontPath);
    const t0 = Date.now();
    const subBuf = Buffer.from(await subsetFont(origBuf, text, { targetFormat: 'woff2' }));
    const elapsed = Date.now() - t0;
    const tables = await inspectSfntTables(subBuf);
    const hasVarAxis = tables.includes('fvar') && (tables.includes('gvar') || tables.includes('CFF2'));

    totalOrig += origBuf.length;
    totalSub += subBuf.length;

    console.log(
      `${fontName}: ${(origBuf.length / 1024).toFixed(1)} KB -> ${(subBuf.length / 1024).toFixed(1)} KB ` +
      `(节省 ${((origBuf.length - subBuf.length) / 1024 / 1024).toFixed(2)} MB, ${elapsed} ms, ` +
      `可变字重=${hasVarAxis ? '保留' : '缺失'}, 表=[${tables.join(',')}])`
    );

    if (!hasVarAxis) {
      throw new Error(`${fontName} 裁剪后缺少可变字重表 (fvar/gvar/CFF2)，已中止写入`);
    }

    if (writeMode) {
      fs.writeFileSync(fontPath, subBuf);
    }
  }

  console.log(
    `总计: ${(totalOrig / 1024 / 1024).toFixed(2)} MB -> ${(totalSub / 1024 / 1024).toFixed(2)} MB ` +
    `(共节省 ${((totalOrig - totalSub) / 1024 / 1024).toFixed(2)} MB, 模式=${writeMode ? '已写入' : '仅试算'})`
  );
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
