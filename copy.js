// ============================================================
// copy.js — 리포트/이미지를 공유 폴더(구글 드라이브 등)로 복사
// share.txt / config.json "공유폴더" 경로로 복사합니다.
//
// [2026-09-28] 복사 성공/실패를 results/copy-status.json 에 기록 (notify.js 가 읽어 알림에 표시)
// [2026-12-02 변경] 매일 멈추던 문제 수정
//   · 이전: reports/screenshots/diffs 폴더 '전체'(약 1.5GB)를 매일 통째로 덮어씀
//           → G: 드라이브 업로드가 느리면 몇 시간씩 멈춰 GitHub 업로드·두레이 알림까지 못 감
//   · 변경 1: 오늘 날짜분만 복사 (리포트 3개 + 오늘 캡쳐/비교 폴더)
//             + 최근 7일 중 드라이브에 '아예 없는' 날짜 폴더만 보충 복사
//   · 변경 2: 제한 시간(기본 5분)을 넘기면 복사를 중단하고 다음 단계로 넘어감
//             (실패로 기록되어 두레이 알림에 표시됨)
//   원본은 copy.js.bak2 에 보관
// ============================================================
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { load } = require('./config.js');

const TIMEOUT_MIN = 5;     // 복사 제한 시간(분)
const BACKFILL_DAYS = 7;   // 드라이브에 빠진 날짜를 며칠 전까지 보충할지

function writeStatus(s) {
  try {
    fs.mkdirSync('results', { recursive: true });
    fs.writeFileSync('results/copy-status.json', JSON.stringify(s, null, 2));
  } catch (e) {
    console.error('상태 기록 실패: ' + (e.message || e));
  }
}

// 이번 실행의 날짜 = results/latest.json 의 date (캡쳐한 날짜와 정확히 일치시키기 위함)
function runDate() {
  try { return JSON.parse(fs.readFileSync('results/latest.json', 'utf-8')).date; }
  catch { return null; }
}

// ─────────────────────────────────────────────
// 작업자(worker) 모드: 실제 복사를 수행. 부모가 제한 시간 동안만 기다린다.
// ─────────────────────────────────────────────
if (process.argv[2] === '--worker') {
  const dest = process.argv[3];
  const date = process.argv[4];
  const status = JSON.parse(process.argv[5]);
  const done = [];
  const errs = [];

  // 공유 폴더(G: 등) 자체가 안 보이면 바로 실패 처리 — 구글 드라이브 로그아웃/연결 끊김
  if (!fs.existsSync(dest)) {
    status.error = '공유 폴더에 접근할 수 없습니다: ' + dest + ' (구글 드라이브 로그인/연결 확인)';
    console.error('  ' + status.error);
    writeStatus(status);
    process.exit(0);
  }

  function copy(rel) {
    if (!fs.existsSync(rel)) return;
    try {
      const to = path.join(dest, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.cpSync(rel, to, { recursive: true, force: true });
      done.push(rel);
      console.log('  복사 완료: ' + rel);
    } catch (e) {
      errs.push(rel + ': ' + (e.message || e));
      console.error('  복사 실패(' + rel + '): ' + (e.message || e));
    }
  }

  // 1) 오늘분 — 리포트 3개 + 오늘 캡쳐/비교 폴더
  for (const f of [date + '.html', 'index.html', 'history.html']) copy(path.join('reports', f));
  copy(path.join('screenshots', date));
  copy(path.join('diffs', date));

  // 2) 보충 — 최근 N일 중 드라이브에 없는 날짜만
  for (const sub of ['screenshots', 'diffs']) {
    if (!fs.existsSync(sub)) continue;
    const days = fs.readdirSync(sub).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < date).sort().slice(-BACKFILL_DAYS);
    for (const d of days) {
      let exists = false;
      try { exists = fs.existsSync(path.join(dest, sub, d)); } catch { exists = false; }
      if (!exists) copy(path.join(sub, d));
    }
  }

  status.copied = done;
  status.ok = done.length > 0 && errs.length === 0;
  status.error = errs.length ? errs.join(' / ') : (done.length ? null : '복사할 항목이 없습니다');
  status.finishedAt = new Date().toISOString();
  writeStatus(status);
  process.exit(0);
}

// ─────────────────────────────────────────────
// 부모 모드 (run.bat 이 부르는 쪽)
// ─────────────────────────────────────────────
const dest = load().sharePath;
const status = { ok: false, dest, copied: [], error: null, at: new Date().toISOString() };

if (!dest) {
  status.ok = true;
  status.skipped = true;
  console.log('공유폴더를 사용하지 않는 설정입니다. 복사를 건너뜁니다.');
  writeStatus(status);
  process.exit(0);
}

const date = runDate();
if (!date) {
  status.error = 'results/latest.json 에서 실행 날짜를 읽지 못했습니다';
  console.error(status.error);
  writeStatus(status);
  process.exit(0);
}
status.date = date;

// 드라이브 연결 확인(existsSync)도 멈출 수 있으므로 작업자 안에서 처리한다.
// 작업자 시작 전 '진행 중' 상태를 먼저 기록 → 강제 종료돼도 흔적이 남는다
writeStatus(Object.assign({}, status, { error: '복사 진행 중 중단됨(시간 초과 또는 강제 종료)' }));

const r = spawnSync(process.execPath, [__filename, '--worker', dest, date, JSON.stringify(status)], {
  stdio: 'inherit',
  timeout: Math.round(TIMEOUT_MIN * 60 * 1000),
  killSignal: 'SIGKILL',
  windowsHide: true,
});

if ((r.error && r.error.code === 'ETIMEDOUT') || r.signal) {
  status.timeout = true;
  status.error = '드라이브 복사가 ' + TIMEOUT_MIN + '분 안에 끝나지 않아 건너뜀 (Google Drive 연결/업로드 상태 확인)';
  console.error('  ' + status.error);
  writeStatus(status);
} else if (r.error) {
  status.error = '복사 작업 실행 실패: ' + (r.error.message || r.error);
  console.error('  ' + status.error);
  writeStatus(status);
} else {
  // 작업자가 최종 상태를 기록함 → 결과만 출력
  try {
    const s = JSON.parse(fs.readFileSync('results/copy-status.json', 'utf-8'));
    console.log(s.ok ? '공유 폴더 복사 완료' : '공유 폴더 복사 일부 실패: ' + s.error);
  } catch { /* 무시 */ }
}
process.exit(0);
