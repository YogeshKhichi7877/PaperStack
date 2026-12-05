const messages = {
  PARSER_PROCESS_FAILED: 'Python exited unexpectedly. Check the worker log for its exit code and diagnostic details; verify available memory and native Python dependencies.',
  PARSER_TIMEOUT: 'Document parsing exceeded its time limit. Check worker CPU/memory and try a smaller paper.',
  PARSER_START_FAILED: 'Python could not start. Check DOCUMENT_PYTHON and executable permissions on the worker.',
  PARSER_DEPENDENCY_FAILED: 'A Python dependency could not load. Check the worker diagnostic module name and reinstall the pinned parser requirements.',
  PARSER_MEMORY_LIMIT: 'The parser ran out of memory. Increase worker memory or reduce the document size.',
  PARSER_FAILED: 'Python reported a parsing error. Check the worker diagnostic exception and stack location.',
  MODEL_CHECKSUM_MISMATCH: 'A parser model is missing or damaged. Re-provision the pinned document models.',
  MODEL_MANIFEST_INCOMPLETE: 'The document model manifest is incomplete. Re-provision the pinned document models.',
  MODEL_RELEASE_MISMATCH: 'The model directory belongs to a different parser release. Provision this release’s pinned models.',
  OCR_MODEL_CHECKSUM_MISMATCH: 'A RapidOCR model is missing or damaged. Reinstall the pinned RapidOCR package and verify its model checksums.',
};
module.exports = code => messages[code] || 'Document processing failed. Check the worker log and extraction stage before retrying.';
