// Pin the ZIP metadata so local and release builds hash the same compressed bytes.
export const reproducibleZip=String.raw`import shutil,sys,zipfile
from pathlib import Path
root=Path(sys.argv[1])
name=lambda p:p.relative_to(root.parent).as_posix()
with zipfile.ZipFile(sys.argv[2],'w') as archive:
 for p in sorted(root.rglob('*'),key=name):
  if p.is_symlink():raise ValueError('unexpected_zip_symlink')
  if not p.is_file():continue
  entry=zipfile.ZipInfo(name(p),(2000,1,1,0,0,0))
  entry.create_system=3
  entry.external_attr=0o100644 << 16
  entry.compress_type=zipfile.ZIP_DEFLATED
  with p.open('rb') as source,archive.open(entry,'w') as output:
   shutil.copyfileobj(source,output,1024*1024)
`;
