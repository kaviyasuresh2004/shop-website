"""Read item rows from a single-page, tabular Tally sales invoice."""
import csv
import difflib
import io
import re
import subprocess
import tempfile
import unicodedata
from pathlib import Path

from PIL import Image, ImageOps


class InvoiceReadError(ValueError):
    pass


def clean_image(raw):
    with Image.open(io.BytesIO(raw)) as opened:
        if opened.width * opened.height > 16_000_000:
            raise InvoiceReadError("Invoice image is too large. Use a smaller scan.")
        image = ImageOps.exif_transpose(opened).convert("L")
    image.thumbnail((1600, 2200))
    image = ImageOps.autocontrast(image)
    width, height = image.size
    original = image.load()
    cleaned = image.copy()
    output = cleaned.load()
    # Remove ruled table borders while keeping runs short enough to be text.
    for horizontal in (True, False):
        rows, columns = (height, width) if horizontal else (width, height)
        minimum = max(28, columns // (6 if horizontal else 10))
        for row in range(rows):
            start = None
            for column in range(columns + 1):
                point = (column, row) if horizontal else (row, column)
                if column < columns and original[point] < 110:
                    if start is None:
                        start = column
                elif start is not None:
                    if column - start >= minimum:
                        for position in range(start, column):
                            output[(position, row) if horizontal else (row, position)] = 255
                    start = None
    if width < 1400:
        factor = 1400 / width
        cleaned = cleaned.resize((1400, round(height * factor)), Image.Resampling.LANCZOS)
    return cleaned


def ocr(raw, extension):
    try:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            if extension == "pdf":
                pdf = folder / "invoice.pdf"
                pdf.write_bytes(raw)
                meta = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True,
                                      timeout=5, check=True).stdout
                if not re.search(r"^Pages:\s+1\s*$", meta, re.M):
                    raise InvoiceReadError("Scan one invoice page at a time or use the CSV export.")
                prefix = folder / "page"
                subprocess.run(["pdftoppm", "-f", "1", "-l", "1", "-scale-to", "2000",
                                "-singlefile", "-png", str(pdf), str(prefix)],
                               capture_output=True, timeout=10, check=True)
                raw = (folder / "page.png").read_bytes()
            image = folder / "clean.png"
            clean_image(raw).save(image)
            return subprocess.run(["tesseract", str(image), "stdout", "-l", "eng", "--psm", "11", "tsv"],
                                  capture_output=True, timeout=15, check=True, text=True,
                                  encoding="utf-8").stdout
    except (OSError, subprocess.SubprocessError, Image.DecompressionBombError) as exc:
        raise InvoiceReadError("Text could not be read. Use a clearer scan or enter the invoice lines for review.") from exc


def extract(tsv):
    words = []
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] != "5" or not row["text"].strip():
            continue
        words.append((row["text"], *(int(row[key]) for key in ("left", "top", "width", "height"))))
    normalized = lambda word: re.sub(r"[^a-z]", "", word.lower())
    heading = next((w for w in words if normalized(w[0]).startswith("description")), None)
    if not heading:
        raise InvoiceReadError("The Description of Goods column could not be located.")
    y = heading[2] + heading[4] / 2
    header = [w for w in words if abs(w[2]+w[4]/2-y) <= 1.3*heading[4] and w[1]>heading[1]]
    qty_header = next((w for w in header if normalized(w[0]) in ("quantity", "quanity", "quantiy", "qty")), None)
    rate_header = next((w for w in header if normalized(w[0]) == "rate"), None)
    if not qty_header or not rate_header or rate_header[1] <= qty_header[1]:
        raise InvoiceReadError("The Quantity and Rate columns could not be located.")
    qty_left = qty_header[1] - max(4, heading[4])
    qty_right = rate_header[1] - max(3, heading[4]/2)
    row_height = max(7, heading[4])
    footer = min((w[2] for w in words if w[2] > y+2*row_height and normalized(w[0]) == "total"),
                 default=float("inf"))
    rows = []
    for token in words:
        text, left, top, width, height = token
        if not qty_left <= left < qty_right or not y+row_height < top < footer:
            continue
        nearby = [w for w in words if qty_left <= w[1] < qty_right and
                  abs(w[2]+w[4]/2-(top+height/2)) <= row_height*0.55]
        nearby.sort(key=lambda w:w[1])
        if token != nearby[0]:
            continue
        measurement = re.fullmatch(r"([1-9]\d{0,5})\s*(PKTS?|NOS?|PCS?|SET|BOX|ROLL|MTR|M|PAIR|KG|L)\.?(?:[|\]]*)",
                                   " ".join(w[0] for w in nearby).strip(), re.I)
        if not measurement:
            continue
        description = sorted((w for w in words if w[1] < qty_left and
                              abs(w[2]+w[4]/2-(top+height/2)) <= row_height*0.55),
                             key=lambda w:w[1])
        label = " ".join(w[0] for w in description).strip()
        label = re.sub(r"^\d+\s*(?:[|]\s*|\s+)", "", label)
        if label:
            rows.append({"description": label, "quantity": int(measurement[1]), "unit": measurement[2].upper()})
    if not rows:
        raise InvoiceReadError("No readable whole-quantity item rows were found.")
    return rows[:300]


def name_key(value):
    value = unicodedata.normalize("NFKC", value.upper())
    return re.sub(r"[^A-Z0-9/]", "", value)


def candidates(c, description):
    key = name_key(description)
    terms = set(re.findall(r"[A-Z]{3,}|\d+/\d+|\d{4,}", description.upper()))
    terms.discard("PKT")
    dimensions = set(re.findall(r"\d+/\d+", description))
    if not terms:
        return []
    scored = []
    for row in c.execute("""SELECT p.sku,p.name,i.unit FROM products p
                           LEFT JOIN inventory_source i ON i.product=p.id
                           LEFT JOIN archived_products a ON a.product=p.id
                           WHERE a.product IS NULL"""):
        name = name_key(row["name"])
        catalog_dimensions = set(re.findall(r"\d+/\d+", row["name"]))
        if dimensions and catalog_dimensions and not dimensions <= catalog_dimensions:
            continue
        overlap = sum(term in name for term in terms)
        if not overlap:
            continue
        score = difflib.SequenceMatcher(None,key,name,autojunk=False).ratio()
        if score >= 0.62:
            scored.append((score, row["sku"], row["name"], row["unit"] or ""))
    best = sorted(scored, reverse=True)[:5]
    return [{"sku":sku,"name":name,"unit":unit,"exact":score == 1.0} for score,sku,name,unit in best]

