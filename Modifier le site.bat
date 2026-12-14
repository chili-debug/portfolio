@echo off
rem Ouvre l editeur du portfolio dans le navigateur.
rem Laisse la fenetre noire ouverte pendant que tu travailles.
cd /d "%~dp0"
python outils\editeur.py
if errorlevel 1 pause
