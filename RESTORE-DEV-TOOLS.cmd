@echo off
cd /d "%~dp0"
node RESTORE-DEPENDENCIES.mjs
if errorlevel 1 pause
