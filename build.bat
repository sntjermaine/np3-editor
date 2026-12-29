@echo off
rem Builds dist\NP3 Editor.exe (one file). Needs: python -m pip install -r requirements.txt pyinstaller
cd /d "%~dp0"
python -m PyInstaller --noconfirm --clean --onefile --windowed --name "NP3 Editor" --icon app.ico ^
  --add-data "index.html;." --add-data "VERSION;." --add-data "template.NP3;." --add-data "emu.js;." --add-data "emu_params.json;." --add-data "emu_nn.json;." --add-data "raw_lut.bin;." --add-data "raw_lut.json;." --add-data "lookref.js;." --add-data "nefmeta.js;." --add-data "jpegenc.js;." --add-data "export-worker.js;." --add-data "explore.js;." --add-data "srgb.icc;." --add-data "lookref-worker.js;." --add-data "lookref_model.json;." ^
  --exclude-module scipy --exclude-module cv2 --exclude-module matplotlib --exclude-module tkinter ^
  app.py
if errorlevel 1 (echo BUILD FAILED & pause & exit /b 1)
echo.
echo Built: %~dp0dist\NP3 Editor.exe
