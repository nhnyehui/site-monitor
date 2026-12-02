@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 사이트 모니터링 - 5~7단계만 다시 실행
rem ============================================================
rem  마무리.bat - 캡쳐/리포트는 끝났는데 복사 단계에서 멈췄을 때 사용
rem   오늘 캡쳐는 다시 하지 않고 [5/7] 복사 ~ [7/7] 두레이 알림만 실행합니다.
rem ============================================================
echo [5/7] 공유 폴더로 복사 중... (최대 5분)
node copy.js

echo [6/7] 웹 게시 확인 중...
node -e "process.exit(require('./config.js').load().useWebPublish?0:1)"
if errorlevel 1 (
  echo   웹 게시를 사용하지 않는 설정입니다. 건너뜁니다.
  if exist "results\push-status.txt" del "results\push-status.txt"
) else (
  node web-history.js
  git add -A
  git commit -m "report %DATE%" 1>nul 2>nul
  git push 1>nul 2>nul
  if errorlevel 1 (
    echo fail> "results\push-status.txt"
    echo   GitHub 업로드 실패 - web-fix.bat 실행 필요
  ) else (
    echo ok> "results\push-status.txt"
  )
)

echo [7/7] 두레이 알림 전송 중...
node notify.js
echo.
echo 완료되었습니다.
pause
