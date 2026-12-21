"""Staff permission, archive and reviewed POS import operations."""
import base64
import binascii
import csv
import hashlib
import io
import json
from datetime import date

SETUP_RIGHTS = ("create", "archive", "price", "stock")
DEFAULT_RIGHTS = dict.fromkeys(SETUP_RIGHTS, True)


def initialize(c):
    c.execute("""CREATE TABLE IF NOT EXISTS worker_rights (
        username TEXT PRIMARY KEY REFERENCES users(name) ON DELETE CASCADE,
        rights TEXT NOT NULL
    )""")
    c.execute("""CREATE TABLE IF NOT EXISTS archived_products (
        product INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE
    )""")
    c.execute("""CREATE TABLE IF NOT EXISTS pos_imports (
        reference TEXT PRIMARY KEY, invoice_date TEXT NOT NULL, actor TEXT NOT NULL,
        filename TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, attachment BLOB NOT NULL,
        lines TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""")


def rights(c, user):
    if user["role"] == "admin":
        return DEFAULT_RIGHTS.copy()
    row = c.execute("SELECT rights FROM worker_rights WHERE username=?", (user["name"],)).fetchone()
    return json.loads(row["rights"]) if row else DEFAULT_RIGHTS.copy()


def require(c, user, right):
    if not rights(c, user)[right]:
        raise PermissionError("Your owner has disabled this permission.")


def save_rights(c, domain, user, d):
    if user["role"] != "admin":
        raise PermissionError("Owner access required.")
    worker = c.execute("SELECT name FROM users WHERE name=? AND role='worker' AND company=?",
                       (d["name"], user["company"])).fetchone()
    value = d["rights"]
    if not worker or not isinstance(value, dict) or set(value) != set(SETUP_RIGHTS):
        raise ValueError("Invalid worker permissions.")
    if any(type(v) is not bool for v in value.values()):
        raise ValueError("Invalid worker permissions.")
    c.execute("INSERT OR REPLACE INTO worker_rights VALUES (?,?)", (worker["name"], json.dumps(value)))
    domain.audit(c, user["name"], "worker permissions updated", {"worker": worker["name"], "rights": value})


def archive(c, domain, user, product, restore=False):
    if restore and user["role"] != "admin":
        raise PermissionError("Owner access required.")
    require(c, user, "archive")
    if not c.execute("SELECT 1 FROM products WHERE id=?", (product,)).fetchone():
        raise ValueError("Unknown product.")
    if restore:
        c.execute("DELETE FROM archived_products WHERE product=?", (product,))
    else:
        c.execute("INSERT OR IGNORE INTO archived_products VALUES (?)", (product,))
    domain.audit(c, user["name"], "product restored" if restore else "product archived", {"product": product})


def attachment(d):
    name = d["filename"].strip()
    if not name or len(name) > 160 or any(ord(ch) < 32 or ch in '/\\' for ch in name):
        raise ValueError("Invalid invoice filename.")
    try:
        raw = base64.b64decode(d["attachment"], validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("Invalid attachment.") from exc
    if not raw or len(raw) > 5_000_000:
        raise ValueError("Attachments must be 5 MB or smaller.")
    ext = name.rsplit(".", 1)[-1].lower()
    if ext == "csv":
        raw.decode("utf-8-sig")
    elif not ((ext == "pdf" and raw.startswith(b"%PDF-"))
              or (ext in ("jpg", "jpeg") and raw.startswith(b"\xff\xd8\xff"))
              or (ext == "png" and raw.startswith(b"\x89PNG\r\n\x1a\n"))):
        raise ValueError("Use CSV, PDF, JPG or PNG.")
    return name, raw, ext


def invoice_lines(c, domain, user, lines, purchase=False):
    if not isinstance(lines, list) or not 1 <= len(lines) <= 300:
        raise ValueError("Include between 1 and 300 invoice lines.")
    totals = {}
    new_names = {}
    for line in lines:
        sku = line["sku"].strip()
        qty = domain.integer(line["quantity"])
        if not sku or not 1 <= qty <= 1000000:
            raise ValueError("Every line needs an SKU and a positive whole quantity.")
        new_name = line.get("new_name", "").strip()
        if len(sku) > 100 or len(new_name) > 200 or (new_name and not purchase):
            raise ValueError("Invalid product SKU or name.")
        if sku in new_names and new_names[sku] != new_name:
            raise ValueError("Conflicting new product names for " + sku)
        new_names[sku] = new_name
        totals[sku] = totals.get(sku, 0) + qty
    result = []
    for sku, qty in totals.items():
        row = c.execute("""SELECT p.id, p.name, s.qty FROM products p
            JOIN stock s ON s.id=p.id AND s.company=1
            LEFT JOIN archived_products a ON a.product=p.id
            WHERE p.sku=? AND a.product IS NULL""", (sku,)).fetchone()
        new_name = new_names[sku]
        if not row:
            if not new_name or c.execute("SELECT 1 FROM products WHERE sku=? COLLATE NOCASE", (sku,)).fetchone():
                raise ValueError("Unknown, archived or conflicting SKU: " + sku)
            require(c, user, "create")
            result.append({"id": None, "sku": sku, "name": new_name,
                           "before": 0, "quantity": qty, "after": qty})
            continue
        if new_name:
            raise ValueError("An existing product already uses SKU " + sku)
        if not purchase and row["qty"] < qty:
            raise ValueError("Insufficient stock for " + sku)
        result.append({"id": row["id"], "sku": sku, "name": row["name"],
                       "before": row["qty"], "quantity": qty, "after": row["qty"]+qty if purchase else row["qty"]-qty})
    return result


def pos(c, domain, user, d, apply):
    name, raw, ext = attachment(d)
    ref = d["reference"].strip().upper()
    day = date.fromisoformat(d["invoice_date"]).isoformat()
    if not ref or len(ref) > 100:
        raise ValueError("Enter an invoice reference.")
    if ref.startswith("PURCHASE |") or "|" in ref:
        raise ValueError("Invalid invoice reference.")
    mode = d.get("mode", "sale")
    if mode not in ("sale", "purchase"):
        raise ValueError("Invalid invoice type.")
    purchase = mode == "purchase"
    if purchase:
        require(c, user, "stock")
        supplier = " ".join(d["supplier"].upper().split())
        if not supplier or len(supplier) > 100 or "|" in supplier:
            raise ValueError("Enter a supplier name without a vertical bar.")
        ref = "PURCHASE | " + supplier + " | " + ref
    digest = hashlib.sha256(raw).hexdigest()
    if c.execute("SELECT 1 FROM pos_imports WHERE reference=? OR digest=?", (ref, digest)).fetchone():
        raise ValueError("This invoice reference or file has already been imported.")
    lines = d.get("lines")
    if lines is None and ext == "csv":
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
        if reader.fieldnames != ["SKU", "Quantity"]:
            raise ValueError("CSV columns must be SKU,Quantity.")
        lines = [{"sku": row["SKU"], "quantity": row["Quantity"]} for row in reader]
    result = invoice_lines(c, domain, user, lines, purchase)
    if apply:
        if d.get("reviewed") != result:
            raise ValueError("Stock or invoice lines changed. Preview again before applying.")
        for row in result:
            if row["id"] is None:
                product = c.execute("INSERT INTO products(sku,name,category,price) VALUES (?,?,?,0)",
                                    (row["sku"], row["name"], "Uncategorised")).lastrowid
                c.execute("INSERT INTO stock VALUES (1,?,?)", (product, row["after"]))
                domain.audit(c, user["name"], "product created from purchase invoice", {"product": product, "reference": ref})
            else:
                c.execute("UPDATE stock SET qty=? WHERE company=1 AND id=?", (row["after"], row["id"]))
        c.execute("INSERT INTO pos_imports(reference,invoice_date,actor,filename,digest,attachment,lines) VALUES (?,?,?,?,?,?,?)",
                  (ref, day, user["name"], name, digest, raw, json.dumps(result)))
        domain.audit(c, user["name"], "purchase invoice received" if purchase else "POS invoice applied", {"reference": ref, "lines": result})
    return {"reference": ref, "lines": result}

