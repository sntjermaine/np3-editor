@echo off
title NP3 Editor
cd /d "%~dp0"
python app.py
if errorlevel 1 pause
