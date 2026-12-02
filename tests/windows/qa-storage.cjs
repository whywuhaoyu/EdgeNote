const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { execFileSync } = require('node:child_process');

const cacheRoot = 'F:\\10_AI\\Cache\\PersonalBuilds\\EdgeNote';
const qaRoot = path.join(cacheRoot, 'qa');
const nativeBuildRoot = path.join(cacheRoot, 'dist-native');
const GiB = 1024n ** 3n;
const minimumEvidenceGiB = 8n;
const minimumScratchGiB = 15n;
const maximumRunGiB = 2;
const processHelper = path.join(__dirname, 'qa-storage-processes.ps1');

function checkFreeSpace(directory, minimumGiB) {
  const { bavail, bsize } = fs.statfsSync(directory, { bigint: true });
  if (bavail * bsize < minimumGiB * GiB) {
    throw Error('验收目录可用空间不足 ' + minimumGiB + ' GiB：' + directory);
  }
}

function checkDirectory(directory) {
  const info = fs.lstatSync(directory);
  const real = fs.realpathSync.native(directory);
  if (!info.isDirectory() || path.resolve(real).toLowerCase() !== path.resolve(directory).toLowerCase()) {
    throw Error('验收目录不可使用目录联接或映射：' + directory);
  }
}

function checkRunSize(directory) {
  let size = 0;
  const pending = [directory];
  while (pending.length) {
    const parent = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(parent, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT' && parent !== directory) continue;
      throw error;
    }
    for (const entry of entries) {
      const filename = path.join(parent, entry.name);
      if (entry.isDirectory()) pending.push(filename);
      if (entry.isFile()) size += fs.lstatSync(filename, { throwIfNoEntry: false })?.size ?? 0;
      if (size > maximumRunGiB * Number(GiB)) {
        throw Error('本轮验收临时文件超过 ' + maximumRunGiB + ' GiB：' + directory);
      }
    }
  }
}

function prepareScratchRoot() {
  const drive = path.parse(qaRoot).root;
  checkFreeSpace(drive, minimumScratchGiB);
  let directory = drive;
  for (const part of qaRoot.slice(drive.length).split(path.sep)) {
    directory = path.join(directory, part);
    try {
      fs.mkdirSync(directory);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    checkDirectory(directory);
  }
}

function writeMarker(directory, name, data) {
  const marker = path.join(directory, name);
  const temporary = marker + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temporary, marker);
}

function queryProcesses(action, ...values) {
  const argumentsForPowerShell = ['-NoProfile', '-NonInteractive', '-File', processHelper,
    '-Action', action, '-OwnerPid', String(process.pid), ...values];
  try {
    const result = execFileSync('pwsh.exe', argumentsForPowerShell, {
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 7000,
    });
    return JSON.parse(result);
  } catch (error) {
    throw Error('无法核对验收进程：' + (error.stderr?.trim() || error.message), { cause: error });
  }
}

function createQaStorage(evidenceDirectory, retainExecutableWithEvidence) {
  const workDirectory = path.resolve(__dirname, '../../work');
  const relative = path.relative(workDirectory, evidenceDirectory);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw Error('验收资料和报告必须写入项目 work 下的隔离目录。');
  }
  checkDirectory(evidenceDirectory);
  checkFreeSpace(evidenceDirectory, minimumEvidenceGiB);
  prepareScratchRoot();
  const { ownerStartedUtc } = queryProcesses('Owner');
  const scratchDirectory = fs.mkdtempSync(path.join(qaRoot, 'qa-'));
  const stagedExecutable = path.join(retainExecutableWithEvidence ? evidenceDirectory : scratchDirectory, 'EdgeNote.exe');
  const ownership = {
    schemaVersion: 1,
    ownerPid: process.pid,
    ownerStartedUtc,
    startedUtc: new Date().toISOString(),
    evidenceDirectory,
    scratchDirectory,
    stagedExecutable,
  };
  writeMarker(scratchDirectory, 'qa-run.json', ownership);
  writeMarker(evidenceDirectory, 'qa-storage.json', ownership);

  let spaceFailure;
  return {
    scratchDirectory,
    stagedExecutable,
    checkSpace() {
      if (spaceFailure) throw spaceFailure;
      try {
        checkFreeSpace(evidenceDirectory, minimumEvidenceGiB);
        checkFreeSpace(scratchDirectory, minimumScratchGiB);
        checkRunSize(scratchDirectory);
      } catch (error) {
        spaceFailure = error;
        throw error;
      }
    },
    async finish(status) {
      const deadline = Date.now() + 30_000;
      do {
        const { processIds } = queryProcesses('Active', '-ScratchDirectory', scratchDirectory,
          '-StagedExecutable', stagedExecutable);
        if (!processIds.length) {
          writeMarker(scratchDirectory, 'qa-finished.json', {
            schemaVersion: 1, ownerPid: ownership.ownerPid, ownerStartedUtc, finishedUtc: new Date().toISOString(), status,
          });
          return;
        }
        await sleep(400);
      } while (Date.now() < deadline);
      throw Error('验收宿主或 WebView2 仍在运行，暂不登记缓存清理：' + scratchDirectory);
    },
  };
}

module.exports = { createQaStorage, nativeBuildRoot };
