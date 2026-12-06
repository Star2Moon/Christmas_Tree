@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================
echo   Happy New Year - 一键打包独立静态成品 (dist)
echo ========================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [提示] 未检测到 Node.js，请先前往 https://nodejs.org 安装 LTS 版本。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] 首次打包，正在安装依赖...
  call npm install
  if %errorlevel% neq 0 (
    echo [错误] 依赖安装失败。
    pause
    exit /b 1
  )
)

echo [2/2] 正在将你的照片与音乐一并打包到 dist 文件夹...
call npm run build
if %errorlevel% neq 0 (
  echo [错误] 打包失败。
  pause
  exit /b 1
)

echo.
echo 打包完成！所有照片、音乐与程序均已整合在 dist 文件夹中。
echo 你可以直接把 dist 文件夹拖到 Netlify Drop / Vercel / Cloudflare Pages 生成永久访问链接。
echo.
pause
