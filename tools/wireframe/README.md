# Export Wireframe / Cadru

Deploy the launcher next to a folder named `Export Wireframe - Cadru` containing these files and the Windows x64 Python 3.12 runtime with NumPy, Pillow, ReportLab and pypdf. Set `PAIC_WF_ROOT` to point to a shared package or `PAIC_WF_PYTHON` to use an existing Python installation. Set `PAIC_ROOT` to the BAZIS resource root containing Texturi. Set `PAIC_WF_MATERIAL_READER` to the configured read-only material reader when it is installed outside the standard Export Tabele package.

F01 resolves hardware thumbnails by native XML material ID. F02 renders native geometry and loads images only for visible triangles. F03 draws orthographic assembly views. Successful native exports keep the PDF. Set `PAIC_WF_KEEP_DIAGNOSTIC=1` to retain the JSON report.
