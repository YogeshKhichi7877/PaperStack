"""Map ordered Docling items into source-grounded blocks, retaining raw references."""
import math
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


class Block(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    blockId: str
    pageNumber: int = Field(ge=1, le=300)
    order: int = Field(ge=0)
    type: Literal["paragraph", "heading", "list", "table", "formula", "figure", "caption", "header", "footer", "exam_instruction", "unknown"]
    text: str = Field(max_length=100000)
    bbox: tuple[float, float, float, float] | None
    ocrConfidence: float | None = Field(default=None, ge=0, le=1)


LABELS = {"text": "paragraph", "paragraph": "paragraph", "section_header": "heading",
    "title": "heading", "list_item": "list", "table": "table", "formula": "formula",
    "picture": "figure", "caption": "caption", "page_header": "header", "page_footer": "footer"}

def expand_table_rows(items):
    """Docling may label an exam's table as document_index, not table.

    Preserve every cell once in row/column order, including question numbers
    and marks. A row keeps the parent table reference and its cell geometry;
    it is a transcription, not an inferred question boundary.
    """
    for item in items:
        cells = (item.get('data') or {}).get('table_cells')
        if not cells:
            yield item
            continue
        rows = {}
        for cell in cells:
            rows.setdefault(cell['start_row_offset_idx'], []).append(cell)
        for row in sorted(rows):
            group = sorted(rows[row], key=lambda cell: cell['start_col_offset_idx'])
            boxes = [cell.get('bbox') for cell in group]
            prov = item.get('prov') or []
            if boxes and all(box and box.get('coord_origin') == 'TOPLEFT' for box in boxes):
                box = {'l': min(b['l'] for b in boxes), 't': min(b['t'] for b in boxes),
                       'r': max(b['r'] for b in boxes), 'b': max(b['b'] for b in boxes), 'coord_origin': 'TOPLEFT'}
                prov = [{'page_no': 1, 'bbox': box}]
            yield {**item, 'label': 'table', 'prov': prov, 'tableRow': row,
                   'tableMarkdown': ' '.join(cell.get('text', '') for cell in group if cell.get('text', '').strip())}


def normalize_page(items, physical_page, width, height, artifact, first_order=0):
    """items are in Docling reading order, never re-sorted by coordinates.

    Each item is a dict containing its raw exported fields plus optional
    tableMarkdown produced by Docling's own table serializer. Original table
    cells, captions and native coordinate origins remain in the raw artifact.
    """
    blocks, provenance, warnings = [], {}, []
    for index, item in enumerate(expand_table_rows(items)):
        kind = LABELS.get(item.get("label"), "unknown")
        text = item.get("orig") or item.get("text") or ""
        if kind == "table":
            text = item.get("tableMarkdown", "")
        marker = item.get("marker")
        if kind == "list" and marker and not text.lstrip().startswith(marker):
            text = f"{marker} {text}"
        block_id = f"p{physical_page}_b{index + 1}"
        locations = item.get("prov") or []
        bbox = None
        issues = []
        if 'tableRow' in item:
            issues.append('TABLE_ROW_REQUIRES_CONTEXT_REVIEW')
        if not item.get("self_ref"):
            issues.append("SOURCE_ITEM_REFERENCE_MISSING")
        if len(locations) == 1 and locations[0].get("page_no") == 1:
            raw = locations[0].get("bbox") or {}
            values = [raw.get(key) for key in ("l", "t", "r", "b")]
            if all(isinstance(v, (int, float)) and math.isfinite(v) for v in values):
                left, top, right, bottom = values
                origin = raw.get("coord_origin")
                if origin == "BOTTOMLEFT":
                    top, bottom = height - top, height - bottom
                elif origin != "TOPLEFT":
                    issues.append("UNKNOWN_COORDINATE_ORIGIN")
                if origin in {"BOTTOMLEFT", "TOPLEFT"} and 0 <= left <= right <= width and 0 <= top <= bottom <= height:
                    bbox = (left, top, right, bottom)
        if bbox is None:
            issues.append("SOURCE_REGION_UNRESOLVED")
        if kind == "formula":
            issues.append("FORMULA_REQUIRES_VISUAL_REVIEW")
        if kind == "figure":
            issues.append("FIGURE_REQUIRES_SOURCE_PAGE")
        if kind == "unknown":
            issues.append("UNRECOGNIZED_LAYOUT_ITEM")
        if kind == "table" and not text.strip():
            issues.append("EMPTY_TABLE_TRANSCRIPTION")
        blocks.append(Block(blockId=block_id, pageNumber=physical_page,
            order=first_order + index, type=kind, text=text, bbox=bbox).model_dump())
        provenance[block_id] = {"artifact": artifact, "selfRef": item.get("self_ref"),
            "physicalPage": physical_page, "artifactPage": 1, "warnings": issues,
            "bbox": bbox, "pageWidth": width, "pageHeight": height, "coordinateOrigin": "TOPLEFT"}
        warnings.extend(issues)
    return blocks, provenance, sorted(set(warnings))
