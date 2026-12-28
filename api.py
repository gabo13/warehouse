"""JSON API for the warehouse application.

All stock changes go through ``stock_movement`` so the database triggers keep
``item_stock`` and the movement journal in sync.
"""

from contextlib import contextmanager
from pathlib import Path
import sqlite3

from flask import Blueprint, current_app, jsonify, request


api = Blueprint("api", __name__, url_prefix="/api")
DB_PATH = Path(__file__).resolve().parent / "data" / "raktar.db"
MOVEMENT_TYPES = {"IN", "OUT", "TRANSFER"}


@contextmanager
def database():
    """Provide a foreign-key-enabled SQLite connection with transaction handling."""
    db_path = current_app.config.get("DATABASE", str(DB_PATH))
    connection = sqlite3.connect(db_path)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def as_dict(row):
    """Convert a SQLite row to a dictionary, preserving ``None`` for no row."""
    return dict(row) if row is not None else None


def json_object():
    """Return the request JSON object or a 400 response when it is invalid."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return None, (jsonify(error="A kérés törzsének JSON objektumnak kell lennie."), 400)
    return data, None


def required_text(data, key, label):
    """Read and trim a required non-empty string from a request object."""
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        return None, (jsonify(error=f"A(z) {label} megadása kötelező."), 400)
    return value.strip(), None


def positive_int(value, label):
    """Validate a value as a strictly positive integer without lossy coercion."""
    if isinstance(value, bool):
        return None, (jsonify(error=f"A(z) {label} pozitív egész szám legyen."), 400)
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None, (jsonify(error=f"A(z) {label} pozitív egész szám legyen."), 400)
    if number <= 0 or str(number) != str(value).strip():
        return None, (jsonify(error=f"A(z) {label} pozitív egész szám legyen."), 400)
    return number, None


def not_found(kind):
    """Build a localized 404 response for a missing resource."""
    return jsonify(error=f"A keresett {kind} nem található."), 404


def category_schema_ready(db):
    """Check whether both category tables are present in the database."""
    tables = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('category', 'item_category')"
        ).fetchall()
    }
    return tables == {"category", "item_category"}


@api.get("/health")
def health():
    """Return the API health status."""
    return jsonify(status="ok")


# Items ---------------------------------------------------------------------
@api.get("/items")
def list_items():
    """List items with total stock, optionally filtered by a search term."""
    search = request.args.get("q", "").strip()
    with database() as db:
        rows = db.execute(
            """SELECT i.id, i.name, i.description,
                      COALESCE(SUM(st.quantity), 0) AS total_quantity
               FROM item AS i
               LEFT JOIN item_stock AS st ON st.item_id = i.id
               WHERE (? = '' OR i.name LIKE ? OR COALESCE(i.description, '') LIKE ?)
               GROUP BY i.id
               ORDER BY i.name COLLATE NOCASE""",
            (search, f"%{search}%", f"%{search}%"),
        ).fetchall()
        return jsonify(items=[as_dict(row) for row in rows])


@api.get("/items/<int:item_id>")
def get_item(item_id):
    """Return an item with its per-storage stock and available categories."""
    with database() as db:
        row = db.execute(
            """SELECT i.id, i.name, i.description,
                      COALESCE(SUM(st.quantity), 0) AS total_quantity
               FROM item AS i LEFT JOIN item_stock AS st ON st.item_id = i.id
               WHERE i.id = ? GROUP BY i.id""",
            (item_id,),
        ).fetchone()
        if row is None:
            return not_found("termék")
        locations = db.execute(
            """SELECT s.id AS storage_id, s.name AS storage_name, st.quantity
               FROM item_stock AS st JOIN storage AS s ON s.id = st.storage_id
               WHERE st.item_id = ? ORDER BY s.name COLLATE NOCASE""",
            (item_id,),
        ).fetchall()
        categories = []
        if category_schema_ready(db):
            categories = db.execute(
                """SELECT c.id, c.name FROM category AS c
                   JOIN item_category AS ic ON ic.category_id = c.id
                   WHERE ic.item_id = ? ORDER BY c.name COLLATE NOCASE""",
                (item_id,),
            ).fetchall()
        result = as_dict(row)
        result["locations"] = [as_dict(location) for location in locations]
        result["categories"] = [as_dict(category) for category in categories]
        return jsonify(item=result)


@api.post("/items")
def create_item():
    """Create an item from the validated JSON request body."""
    data, error = json_object()
    if error:
        return error
    name, error = required_text(data, "name", "terméknév")
    if error:
        return error
    description = data.get("description")
    if description is not None and not isinstance(description, str):
        return jsonify(error="A leírás szöveg legyen."), 400
    with database() as db:
        cursor = db.execute(
            "INSERT INTO item (name, description) VALUES (?, ?)",
            (name, description),
        )
        item_id = cursor.lastrowid
        return jsonify(id=item_id, name=name, description=description), 201


@api.patch("/items/<int:item_id>")
def update_item(item_id):
    """Update an item's name or description using supplied fields."""
    data, error = json_object()
    if error:
        return error
    allowed = {"name", "description"}
    if not data or set(data) - allowed:
        return jsonify(error="Csak a name és description mezők módosíthatók."), 400
    with database() as db:
        old = db.execute("SELECT id, name, description FROM item WHERE id = ?", (item_id,)).fetchone()
        if old is None:
            return not_found("termék")
        name = data.get("name", old["name"])
        description = data.get("description", old["description"])
        if not isinstance(name, str) or not name.strip():
            return jsonify(error="A terméknév nem lehet üres."), 400
        if "description" in data and description is not None and not isinstance(description, str):
            return jsonify(error="A leírás szöveg vagy null legyen."), 400
        db.execute(
            "UPDATE item SET name = ?, description = ? WHERE id = ?",
            (name.strip(), description, item_id),
        )
        row = db.execute("SELECT id, name, description FROM item WHERE id = ?", (item_id,)).fetchone()
        return jsonify(item=as_dict(row))


@api.delete("/items/<int:item_id>")
def delete_item(item_id):
    """Delete an item and return 404 if the item does not exist."""
    with database() as db:
        cursor = db.execute("DELETE FROM item WHERE id = ?", (item_id,))
        if cursor.rowcount == 0:
            return not_found("termék")
        return "", 204


# Storage hierarchy ---------------------------------------------------------
@api.get("/storages")
def list_storages():
    """List storage locations as a hierarchy with readable full paths."""
    with database() as db:
        rows = db.execute(
            """WITH RECURSIVE tree(id, parent_id, name, description, path) AS (
                   SELECT id, parent_id, name, description, name
                   FROM storage WHERE parent_id IS NULL
                   UNION ALL
                   SELECT s.id, s.parent_id, s.name, s.description,
                          tree.path || ' / ' || s.name
                   FROM storage AS s JOIN tree ON s.parent_id = tree.id
               )
               SELECT id, parent_id, name, description, path FROM tree
               ORDER BY path COLLATE NOCASE"""
        ).fetchall()
        return jsonify(storages=[as_dict(row) for row in rows])


@api.get("/storages/<int:storage_id>")
def get_storage(storage_id):
    """Return a storage location and the stock currently held there."""
    with database() as db:
        row = db.execute("SELECT id, parent_id, name, description FROM storage WHERE id = ?", (storage_id,)).fetchone()
        if row is None:
            return not_found("tároló")
        stock = db.execute(
            """SELECT i.id AS item_id, i.name AS item_name, st.quantity
               FROM item_stock AS st JOIN item AS i ON i.id = st.item_id
               WHERE st.storage_id = ? ORDER BY i.name COLLATE NOCASE""",
            (storage_id,),
        ).fetchall()
        result = as_dict(row)
        result["stock"] = [as_dict(entry) for entry in stock]
        return jsonify(storage=result)


@api.post("/storages")
def create_storage():
    """Create a storage location with an optional parent and description."""
    data, error = json_object()
    if error:
        return error
    name, error = required_text(data, "name", "tárolónév")
    if error:
        return error
    parent_id = data.get("parent_id")
    if parent_id is not None:
        parent_id, error = positive_int(parent_id, "parent_id")
        if error:
            return error
    description = data.get("description")
    if description is not None and not isinstance(description, str):
        return jsonify(error="A leírás szöveg vagy null legyen."), 400
    with database() as db:
        cursor = db.execute(
            "INSERT INTO storage (parent_id, name, description) VALUES (?, ?, ?)",
            (parent_id, name, description),
        )
        return jsonify(id=cursor.lastrowid, parent_id=parent_id, name=name, description=description), 201


@api.patch("/storages/<int:storage_id>")
def update_storage(storage_id):
    """Update storage details while preventing invalid parent relationships."""
    data, error = json_object()
    if error:
        return error
    if not data or set(data) - {"name", "parent_id", "description"}:
        return jsonify(error="name, parent_id és description mezők módosíthatók."), 400
    with database() as db:
        old = db.execute("SELECT id, parent_id, name, description FROM storage WHERE id = ?", (storage_id,)).fetchone()
        if old is None:
            return not_found("tároló")
        name = data.get("name", old["name"])
        if not isinstance(name, str) or not name.strip():
            return jsonify(error="A tárolónév nem lehet üres."), 400
        parent_id = data.get("parent_id", old["parent_id"])
        if parent_id is not None:
            parent_id, error = positive_int(parent_id, "parent_id")
            if error:
                return error
            if parent_id == storage_id:
                return jsonify(error="A tároló nem lehet saját maga szülője."), 400
            descendant = db.execute(
                """WITH RECURSIVE descendants(id) AS (
                       SELECT id FROM storage WHERE parent_id = ?
                       UNION ALL
                       SELECT s.id FROM storage s JOIN descendants d ON s.parent_id = d.id
                   ) SELECT 1 FROM descendants WHERE id = ?""",
                (storage_id, parent_id),
            ).fetchone()
            if descendant:
                return jsonify(error="A tároló nem helyezhető a saját al-tárolója alá."), 400
        description = data.get("description", old["description"])
        if description is not None and not isinstance(description, str):
            return jsonify(error="A leírás szöveg vagy null legyen."), 400
        db.execute(
            "UPDATE storage SET parent_id = ?, name = ?, description = ? WHERE id = ?",
            (parent_id, name.strip(), description, storage_id),
        )
        row = db.execute("SELECT id, parent_id, name, description FROM storage WHERE id = ?", (storage_id,)).fetchone()
        return jsonify(storage=as_dict(row))


@api.delete("/storages/<int:storage_id>")
def delete_storage(storage_id):
    """Delete a storage location or return 404 when it is absent."""
    with database() as db:
        cursor = db.execute("DELETE FROM storage WHERE id = ?", (storage_id,))
        if cursor.rowcount == 0:
            return not_found("tároló")
        return "", 204


# Stock and movement journal ------------------------------------------------
@api.get("/stock")
def list_stock():
    """List stock balances, optionally filtered by item and storage IDs."""
    item_id = request.args.get("item_id", type=int)
    storage_id = request.args.get("storage_id", type=int)
    with database() as db:
        rows = db.execute(
            """SELECT st.item_id, i.name AS item_name, st.storage_id,
                      s.name AS storage_name, st.quantity
               FROM item_stock st JOIN item i ON i.id = st.item_id
               JOIN storage s ON s.id = st.storage_id
               WHERE (? IS NULL OR st.item_id = ?)
                 AND (? IS NULL OR st.storage_id = ?)
               ORDER BY i.name COLLATE NOCASE, s.name COLLATE NOCASE""",
            (item_id, item_id, storage_id, storage_id),
        ).fetchall()
        return jsonify(stock=[as_dict(row) for row in rows])


@api.get("/movements")
def list_movements():
    """List recent stock movements with optional filters and a bounded limit."""
    item_id = request.args.get("item_id", type=int)
    storage_id = request.args.get("storage_id", type=int)
    limit = request.args.get("limit", default=100, type=int)
    if limit < 1 or limit > 500:
        return jsonify(error="A limit 1 és 500 közötti legyen."), 400
    with database() as db:
        rows = db.execute(
            """SELECT m.id, m.item_id, i.name AS item_name, m.movement_type,
                      m.source_storage_id, src.name AS source_storage_name,
                      m.destination_storage_id, dst.name AS destination_storage_name,
                      m.quantity, m.created_at, m.note
               FROM stock_movement m JOIN item i ON i.id = m.item_id
               LEFT JOIN storage src ON src.id = m.source_storage_id
               LEFT JOIN storage dst ON dst.id = m.destination_storage_id
               WHERE (? IS NULL OR m.item_id = ?)
                 AND (? IS NULL OR m.source_storage_id = ? OR m.destination_storage_id = ?)
               ORDER BY m.id DESC LIMIT ?""",
            (item_id, item_id, storage_id, storage_id, storage_id, limit),
        ).fetchall()
        return jsonify(movements=[as_dict(row) for row in rows])


@api.post("/movements")
def create_movement():
    """Create a validated stock movement and return the recorded movement."""
    data, error = json_object()
    if error:
        return error
    item_id, error = positive_int(data.get("item_id"), "item_id")
    if error:
        return error
    movement_type = data.get("movement_type")
    if movement_type not in MOVEMENT_TYPES:
        return jsonify(error="A movement_type értéke IN, OUT vagy TRANSFER legyen."), 400
    quantity, error = positive_int(data.get("quantity"), "quantity")
    if error:
        return error
    source_id = data.get("source_storage_id")
    destination_id = data.get("destination_storage_id")
    if source_id is not None:
        source_id, error = positive_int(source_id, "source_storage_id")
        if error:
            return error
    if destination_id is not None:
        destination_id, error = positive_int(destination_id, "destination_storage_id")
        if error:
            return error
    if movement_type == "IN" and (source_id is not None or destination_id is None):
        return jsonify(error="IN esetén csak destination_storage_id adható meg."), 400
    if movement_type == "OUT" and (source_id is None or destination_id is not None):
        return jsonify(error="OUT esetén csak source_storage_id adható meg."), 400
    if movement_type == "TRANSFER" and (source_id is None or destination_id is None or source_id == destination_id):
        return jsonify(error="TRANSFER esetén eltérő forrás- és cél-tároló szükséges."), 400
    note = data.get("note")
    if note is not None and not isinstance(note, str):
        return jsonify(error="A megjegyzés szöveg vagy null legyen."), 400
    with database() as db:
        cursor = db.execute(
            """INSERT INTO stock_movement
               (item_id, movement_type, source_storage_id, destination_storage_id, quantity, note)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (item_id, movement_type, source_id, destination_id, quantity, note),
        )
        row = db.execute(
            "SELECT id, item_id, movement_type, source_storage_id, destination_storage_id, quantity, created_at, note FROM stock_movement WHERE id = ?",
            (cursor.lastrowid,),
        ).fetchone()
        return jsonify(movement=as_dict(row)), 201


# Categories ---------------------------------------------------------------
@api.get("/categories")
def list_categories():
    """List categories with their item counts when the category schema exists."""
    with database() as db:
        if not category_schema_ready(db):
            return jsonify(error="Az adatbázis kategória-táblái még nincsenek létrehozva."), 503
        rows = db.execute(
            """SELECT c.id, c.name, COUNT(ic.item_id) AS item_count
               FROM category c LEFT JOIN item_category ic ON ic.category_id = c.id
               GROUP BY c.id ORDER BY c.name COLLATE NOCASE"""
        ).fetchall()
        return jsonify(categories=[as_dict(row) for row in rows])


@api.post("/categories")
def create_category():
    """Create a category after checking the category schema is available."""
    data, error = json_object()
    if error:
        return error
    name, error = required_text(data, "name", "kategórianév")
    if error:
        return error
    with database() as db:
        if not category_schema_ready(db):
            return jsonify(error="Az adatbázis kategória-táblái még nincsenek létrehozva."), 503
        cursor = db.execute("INSERT INTO category (name) VALUES (?)", (name,))
        return jsonify(id=cursor.lastrowid, name=name), 201


@api.put("/items/<int:item_id>/categories")
def set_item_categories(item_id):
    """Replace the category assignments for an item with the supplied IDs."""
    data, error = json_object()
    if error:
        return error
    category_ids = data.get("category_ids")
    if not isinstance(category_ids, list):
        return jsonify(error="A category_ids tömb legyen."), 400
    parsed = []
    for category_id in category_ids:
        category_id, error = positive_int(category_id, "category_id")
        if error:
            return error
        parsed.append(category_id)
    if len(set(parsed)) != len(parsed):
        return jsonify(error="A category_ids nem tartalmazhat ismétlődést."), 400
    with database() as db:
        if not category_schema_ready(db):
            return jsonify(error="Az adatbázis kategória-táblái még nincsenek létrehozva."), 503
        if db.execute("SELECT 1 FROM item WHERE id = ?", (item_id,)).fetchone() is None:
            return not_found("termék")
        db.execute("DELETE FROM item_category WHERE item_id = ?", (item_id,))
        db.executemany(
            "INSERT INTO item_category (item_id, category_id) VALUES (?, ?)",
            [(item_id, category_id) for category_id in parsed],
        )
        return jsonify(item_id=item_id, category_ids=parsed)


@api.errorhandler(sqlite3.IntegrityError)
def integrity_error(error):
    """Translate SQLite integrity failures into localized API responses."""
    message = str(error)
    if "Nincs elegendo keszlet" in message:
        return jsonify(error="Nincs elegendő készlet a forrás-tárolóban."), 409
    if "FOREIGN KEY constraint failed" in message:
        return jsonify(error="A hivatkozott rekord nem található, vagy a rekord használatban van."), 409
    return jsonify(error="Az adatbázis elutasította a műveletet."), 400


@api.errorhandler(sqlite3.OperationalError)
def operational_error(error):
    """Log an SQLite operational failure and return a generic server error."""
    current_app.logger.exception("Warehouse API database error")
    return jsonify(error="Adatbázis-hiba történt."), 500
