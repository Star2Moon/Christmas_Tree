@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================
echo   Happy New Year - 3D 新年光影礼盒 一键启动
echo ========================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [提示] 未检测到 Node.js，请先前往 https://nodejs.org 安装 LTS 版本后再双击运行。
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] 首次运行，正在安装依赖（请保持联网，约需 1-2 分钟）...
  call npm install
  if %errorlevel% neq 0 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo [2/3] 正在扫描 public\photos 与 public\music 并构建专属新年礼盒...
call npm run build
if %errorlevel% neq 0 (
  echo [错误] 构建失败，请查看上方报错信息。
  pause
  exit /b 1
)

echo [3/3] 启动成功！即将自动打开浏览器（关闭本窗口即可退出）...
echo 访问地址：http://localhost:3000
echo.
call npx vite preview --port 3000 --host 127.0.0.1 --open
pause
