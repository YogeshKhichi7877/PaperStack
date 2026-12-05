import unittest
from app.block_normalizer import normalize_page


def item(label, text, **extra):
    return {"label": label, "text": text, "self_ref": "#/texts/0", "prov": [
        {"page_no": 1, "bbox": {"l": 10, "t": 90, "r": 80, "b": 70, "coord_origin": "BOTTOMLEFT"}}], **extra}


class NormalizerTests(unittest.TestCase):
    def test_document_index_table_keeps_question_cells_in_row_order(self):
        table = item('document_index', '', data={'table_cells': [
            {'start_row_offset_idx': 1, 'start_col_offset_idx': 1, 'text': '(i) Explain the curve.'},
            {'start_row_offset_idx': 0, 'start_col_offset_idx': 0, 'text': 'Q1.'},
            {'start_row_offset_idx': 1, 'start_col_offset_idx': 2, 'text': '[5 marks]'},
        ]})
        blocks, provenance, warnings = normalize_page([table], 1, 100, 100, 'page-001.json')
        self.assertEqual([block['text'] for block in blocks], ['Q1.', '(i) Explain the curve. [5 marks]'])
        self.assertEqual(provenance['p1_b2']['selfRef'], '#/texts/0')
        self.assertIn('TABLE_ROW_REQUIRES_CONTEXT_REVIEW', warnings)

    def test_symbols_original_wording_and_physical_coordinates_survive(self):
        blocks, provenance, warnings = normalize_page([item("text", "modified", orig="Q2(ii) α ≤ β; ∫ x² dx")], 4, 100, 100, "p4.json", 7)
        self.assertEqual(blocks[0]["text"], "Q2(ii) α ≤ β; ∫ x² dx")
        self.assertEqual(blocks[0]["bbox"], (10.0, 10.0, 80.0, 30.0))
        self.assertEqual(blocks[0]["pageNumber"], 4)
        self.assertEqual(blocks[0]["order"], 7)
        self.assertIsNone(blocks[0]["ocrConfidence"])
        self.assertEqual(provenance["p4_b1"]["selfRef"], "#/texts/0")
        self.assertEqual(provenance["p4_b1"]["bbox"], tuple(blocks[0]["bbox"]))
        self.assertEqual(provenance["p4_b1"]["pageWidth"], 100)
        self.assertEqual(provenance["p4_b1"]["pageHeight"], 100)
        self.assertEqual(provenance["p4_b1"]["coordinateOrigin"], "TOPLEFT")
        self.assertEqual(warnings, [])

    def test_numbered_lists_keep_their_source_marker(self):
        blocks, _, _ = normalize_page([item("list_item", "Explain paging.", marker="2(i)")], 1, 100, 100, "p1.json")
        self.assertEqual(blocks[0]["text"], "2(i) Explain paging.")

    def test_tables_figures_and_formulas_are_retained_and_flagged(self):
        blocks, _, warnings = normalize_page([item("table", "", tableMarkdown="| x | y |\n| 1 | 2 |"), item("picture", ""), item("formula", "x²+y²")], 1, 100, 100, "p1.json")
        self.assertEqual([block["type"] for block in blocks], ["table", "figure", "formula"])
        self.assertIn("1 | 2", blocks[0]["text"])
        self.assertIn("FIGURE_REQUIRES_SOURCE_PAGE", warnings)
        self.assertIn("FORMULA_REQUIRES_VISUAL_REVIEW", warnings)

    def test_missing_or_invalid_coordinates_do_not_receive_invented_boxes(self):
        blocks, _, warnings = normalize_page([item("text", "Question", prov=[])], 2, 100, 100, "p2.json")
        self.assertIsNone(blocks[0]["bbox"])
        self.assertIn("SOURCE_REGION_UNRESOLVED", warnings)


if __name__ == "__main__":
    unittest.main()
