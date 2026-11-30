@echo off
rem Double-click to start CC WebUI in its own console window (Ctrl+C or closing it stops the server).
rem Started through "start" so Ctrl+C ends it without cmd asking "Terminate batch job (Y/N)?".
where node >nul 2>nul || (echo Node.js was not found. Install it from https://nodejs.org and try again. & pause & exit /b 1)
start "CC WebUI" node "%~dp0desktop\launch.mjs" %*
