"""Generate disposable local image and PDF fixtures; no course files are modified."""
from pathlib import Path
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4

out=Path('/private/tmp/ds-board-import-qa')
out.mkdir(exist_ok=True)
noise=Image.effect_noise((2800,1800),64).convert('RGB')
noise.save(out/'large-image.png')
pdf=canvas.Canvas(str(out/'pages.pdf'),pagesize=A4)
for page,color in enumerate([(0.8,0.1,0.1),(0.1,0.6,0.2),(0.1,0.2,0.8),(0.6,0.1,0.6)],1):
    pdf.setFillColorRGB(*color);pdf.setFont('Helvetica-Bold',28)
    pdf.drawString(48,780,f'PAGE {page} - MATHEMATICS')
    pdf.setFillColorRGB(0,0,0);pdf.setFont('Helvetica',15)
    for line in range(20):pdf.drawString(48,725-line*28,f'{line+1}.   f(x) = 2x + {page}      x = {line-page}')
    pdf.setStrokeColorRGB(*color);pdf.line(48,80,540,80);pdf.showPage()
pdf.save()
print(f'Created PDF and PNG fixtures in {out}; PNG bytes: {(out/"large-image.png").stat().st_size}')
