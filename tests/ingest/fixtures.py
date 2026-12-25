"""Generate non-production fixtures under .cache/ingest. See docs/IMPORTS.md."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import subprocess
import shutil

import pymupdf as fitz
from docx import Document
from pptx import Presentation
from reportlab.pdfgen.canvas import Canvas


root = Path(__file__).resolve().parents[2]
target = root / '.cache/ingest'
target.mkdir(exist_ok=True, parents=True)

doc = Document()
doc.core_properties.title = 'A map of tides'
doc.core_properties.author = 'Test Author'
doc.add_heading('Tide pools', 1)
paragraph = doc.add_paragraph('We watched the inter')
paragraph.add_run('tidal').bold = True
paragraph.add_run(' pools change.')
paragraph.add_run(' Do not read this hidden annotation.').font.hidden = True
doc.add_heading('The return', 1)
doc.add_paragraph('By noon the water had returned.')
doc.sections[0].header.paragraphs[0].text = 'Do not read this header'
doc.save(target / 'sample.docx')

slides = Presentation()
slides.core_properties.title = 'Workshop'
slides.core_properties.author = 'Presentation Author'
for title, body in [('After', 'The last step'), ('Before', 'The first step')]:
    slide = slides.slides.add_slide(slides.slide_layouts[1])
    slide.shapes.title.text = title
    slide.placeholders[1].text = body
    slide.notes_slide.notes_text_frame.text = title + ' speaker note'
# Reverse declared presentation order without renaming the XML resources.
order = slides.slides._sldIdLst
order.insert(0, order[-1])
slides.save(target / 'workshop.pptx')

with ZipFile(target / 'sample.epub', 'w', ZIP_DEFLATED) as z:
    z.writestr('mimetype', 'application/epub+zip')
    z.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="Book/content.opf"/></rootfiles></container>')
    z.writestr('Book/content.opf', """<package xmlns:dc="http://purl.org/dc/elements/1.1/">
      <metadata><dc:title>River birds</dc:title><dc:creator>A. Author</dc:creator><dc:language>en</dc:language></metadata>
      <manifest>
        <item id="a" href="text/Lake.xhtml"/><item id="b" href="text/Into%20the%20woods.xhtml"/>
        <item id="c" href="text/Skip.xhtml"/>
      </manifest>
      <spine><itemref idref="b"/><itemref idref="c" linear="no"/><itemref idref="a"/></spine>
      </package>""")
    z.writestr('Book/text/Lake.xhtml', '<html><body><h2>At the lake</h2><p>Blue wings beat.</p></body></html>')
    z.writestr('Book/text/Into the woods.xhtml', '<html><body><h1>In the woods</h1><p>A king<strong>fisher</strong> flew.</p><nav>Skip</nav></body></html>')
    z.writestr('Book/text/Skip.xhtml', '<p>Not in the reading order.</p>')

with ZipFile(target / 'invalid-path.docx', 'w', ZIP_DEFLATED) as z:
    z.writestr('../word/document.xml', '<doc/>')
with ZipFile(target / 'protected.epub', 'w', ZIP_DEFLATED) as z:
    z.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>')
    z.writestr('META-INF/encryption.xml', '<encryption><CipherReference URI="chapter.xhtml"/></encryption>')
    z.writestr('book.opf', '<package><manifest><item id="a" href="chapter.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>')

# Rasterize an original page, then embed the resulting raster as the only
# content of a separate PDF. No searchable text layer survives this step.
page = Canvas(str(target / 'page.pdf'), pagesize=(600, 300))
page.setFont('Helvetica', 24)
for i, line in enumerate([
    'The morning sun filled the quiet library',
    'with light. A young reader opened a book',
    'and began to read.',
]):
    page.drawString(45, 210 - 42 * i, line)
page.save()
with fitz.open(target / 'page.pdf') as pdf:
    pdf[0].get_pixmap(matrix=fitz.Matrix(2, 2)).save(target / 'scan.png')
scan = Canvas(str(target / 'scan.pdf'), pagesize=(600, 300))
scan.setTitle('Sunlight')
scan.drawImage(str(target / 'scan.png'), 0, 0, 600, 300)
scan.save()

book = Canvas(str(target / 'long.pdf'), pagesize=(600, 800))
book.setTitle('River journal')
book.setAuthor('Test Author')
for i in range(240):
    book.setFont('Helvetica', 10)
    book.drawString(50, 765, 'DAILY RIVER JOURNAL')
    book.drawString(280, 35, f'Page {i + 1} of 240')
    if i % 20 == 0:
        chapter = 'Crossing ' + str(1 + i // 20)
        book.bookmarkPage(chapter)
        book.addOutlineEntry(chapter, chapter)
        book.setFont('Helvetica-Bold', 20)
        book.drawString(60, 680, chapter)
    book.setFont('Helvetica', 12)
    for j in range(26):
        book.drawString(60, 620 - j * 18, f'On day {i + 1} the journal recorded river sample {j + 1} near the northern crossing.')
    book.showPage()
book.save()

columns = Canvas(str(target / 'columns.pdf'), pagesize=(600, 800))
columns.setTitle('March journal')
columns.setFont('Helvetica', 12)
for i in range(12):
    # Force interleaving in the PDF content stream.
    columns.drawString(30, 655 - i * 18, f'Left bank observation number {i + 1} near the bay.')
    columns.drawString(318, 655 - i * 18, f'Right bank observation number {i + 1} on the hill.')
columns.save()

mixed = Canvas(str(target / 'mixed.pdf'), pagesize=(600, 300))
mixed.drawString(45, 180, 'The first page contains this searchable sentence.')
mixed.showPage()
mixed.drawImage(str(target / 'scan.png'), 0, 0, 600, 300)
mixed.showPage()
mixed.drawString(45, 180, 'The final page contains this searchable sentence.')
mixed.save()

(target / 'speech.vtt').write_text(
    'WEBVTT\n\n00:00.000 --> 00:03.100\nThe morning sun filled the quiet library with light.\n\n'
    '00:03.100 --> 00:06.100\nA young reader opened a book and began to read.\n',
    encoding='utf8',
)
if (target / 'speech.wav').is_file() and shutil.which('ffmpeg'):
    prefix = ['ffmpeg', '-nostdin', '-v', 'error', '-y']
    for ext in ['mp3', 'm4a', 'ogg']:
        subprocess.run(prefix + ['-i', 'speech.wav', '-metadata', 'title=Morning light', '-metadata',
                                'artist=A test reader', 'speech.' + ext], cwd=target, check=True)
    subprocess.run(prefix + ['-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=15', '-i', 'speech.wav',
                             '-shortest', '-c:v', 'libx264', '-threads', '1', '-c:a', 'aac', 'speech.mp4'],
                   cwd=target, check=True)
    subprocess.run(prefix + ['-stream_loop', '5', '-i', 'speech.wav', '-ar', '44100', '-ac', '2', 'long.wav'],
                   cwd=target, check=True)
print('Generated fixtures at', target)
