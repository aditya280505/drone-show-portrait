#!/usr/bin/env python3
"""Embed a photo into photo.js so index.html works by double-clicking.
Usage:  python3 make-photo.py my-photo.jpg"""
import base64, sys, mimetypes, pathlib
src = pathlib.Path(sys.argv[1])
mime = mimetypes.guess_type(src.name)[0] or "image/jpeg"
b64 = base64.b64encode(src.read_bytes()).decode()
pathlib.Path(__file__).with_name("photo.js").write_text('window.PHOTO_SRC = "data:%s;base64,%s";\n' % (mime, b64))
print("photo.js written - now open index.html")
