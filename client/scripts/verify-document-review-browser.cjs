const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '../../.cache/browser-qa/node_modules/playwright-core');
const root = path.resolve(process.env.DOCUMENT_REVIEW_BUILD_PATH || 'client/build');
const id = '507f1f77bcf86cd799439011';
const permissions = { allowOriginalDisplay: true, permissionSource: 'Synthetic QA fixture' };
const candidate = { _id: 'draft', origin: 'extraction', reviewStatus: 'pending', payload: { questionNumber: '2', questionText: '(i) Find the derivative of x².\n(ii) Explain the result.', pageStart: 1, pageEnd: 2, sourceBlockIds: ['p1-b1', 'p2-b1'], sourceProvenance: [1, 2].map(physicalPage => ({ physicalPage, pageWidth: 400, pageHeight: 500, coordinateOrigin: 'TOPLEFT', bbox: [18, 44, 310, 64] })), validationIssues: ['formula_needs_review'] } };
candidate.audit = [
  { action: 'edit', actor: 'fixture-admin', at: '2026-11-28T06:00:00Z', before: { ...candidate.payload, questionText: '(i) Find the derivative of x².' }, after: candidate.payload },
  { action: 'approve', actor: 'fixture-reviewer', at: '2026-11-28T07:00:00Z', before: 'pending', after: 'approved' },
];
candidate.reviewStatus = 'approved';
function pdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>', null, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const [index, text] of [[3, 'Q2(i) Find the derivative of x squared.'], [5, 'Q2(ii) Explain the result.']]) {
    const stream = `BT /F1 14 Tf 20 440 Td (${text}) Tj ET`;
    objects[index] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  let out = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
  const start = Buffer.byteLength(out); out += `xref\n0 8\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => out += `${String(offset).padStart(10, '0')} 00000 n \n`);
  return Buffer.from(out + `trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
}
(async () => {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    const file = path.resolve(root, '.' + name);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) && path.extname(file)) { res.writeHead(404).end(); return; }
    const actual = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
    res.setHeader('Content-Type', ({ '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html' })[path.extname(actual)] || 'application/octet-stream');
    fs.createReadStream(actual).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH, headless: true });
    const results = [];
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = []; let sourceRequests = 0;
      let extraDrafts = [], combinedDraft = null;
      let questionOrder = { revision: 0, questions: [
        { id: 'published-one', sequence: 1, number: '1', status: 'reviewed', preview: 'Explain memory paging and its benefits.' },
        { id: 'published-two', sequence: 2, number: '2', status: 'reviewed', preview: 'Compare segmentation with paging.' },
      ] };
      page.on('pageerror', error => errors.push(error.stack || error.message));
      await page.addInitScript(() => sessionStorage.setItem('adminToken', 'fixture-token-not-real'));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith('/api/')) {
          let body = {};
          if (url.pathname.endsWith(`/question-candidates/paper/${id}/order`)) {
            if (route.request().method() === 'PUT') {
              const input = route.request().postDataJSON();
              assert.deepEqual(input, { revision: 0, questions: [{ id: 'published-two', sequence: 2 }, { id: 'published-one', sequence: 1 }] });
              questionOrder = { revision: 1, questions: input.questions.map((ref, index) => ({ ...questionOrder.questions.find(row => row.id === ref.id), sequence: index + 1 })) };
              body = { revision: 1, changed: true };
            } else body = questionOrder;
          }
          if (url.pathname.endsWith('/question-extraction/status')) body = { version: 'document-intelligence-v1', ai: {}, stages: [] };
          if (url.pathname.endsWith('/question-extraction/papers')) body = { papers: [{ _id: id, subject: 'Mathematics QA fixture', subjectCode: 'MA101', branch: 'CSE', semester: 1, year: 2026, examType: 'Mid-Sem', questionExtractionStatus: 'partial', hasPdf: true, questionCount: 0 }] };
          if (url.pathname.endsWith(`/question-candidates/paper/${id}`)) body = { permissions, candidates: [...(combinedDraft ? [combinedDraft] : []), candidate, ...extraDrafts], runs: [] };
          if (url.pathname.endsWith(`/question-candidates/paper/${id}/merge`)) {
            const input = route.request().postDataJSON();
            assert.deepEqual(input, { questionNumber: '2', candidates: [{ id: 'draft', revision: 3 }, { id: 'draft-two', revision: 0 }] });
            combinedDraft = { ...candidate, _id: 'merged-draft', revision: 0, reviewStatus: 'pending',
              payload: { ...candidate.payload, questionText: candidate.payload.questionText + '\n\n' + extraDrafts[0].payload.questionText } };
            candidate.reviewStatus = 'superseded'; extraDrafts[0].reviewStatus = 'superseded';
            body = { candidate: combinedDraft };
          }
          if (url.pathname.endsWith('/question-candidates/merged-draft/split')) {
            const input = route.request().postDataJSON();
            assert.equal(input.revision, 0); assert.deepEqual(input.questionNumbers, ['2', '3']);
            assert.equal(input.offset, combinedDraft.payload.questionText.indexOf('(iii)'));
            const text = combinedDraft.payload.questionText;
            const children = [text.slice(0, input.offset), text.slice(input.offset)].map((part, index) => ({
              ...combinedDraft, _id: `split-${index}`, reviewStatus: 'pending', payload: { ...combinedDraft.payload,
                questionNumber: input.questionNumbers[index], questionText: part, pageStart: null, pageEnd: null, sourceReferenceScope: 'parent_candidate' },
            }));
            combinedDraft.reviewStatus = 'superseded'; extraDrafts.push(...children);
            body = { candidates: children };
          }
          if (url.pathname.endsWith('/question-candidates/draft/figure-review')) {
            const input = route.request().postDataJSON();
            assert.equal(input.revision, 2);
            assert.equal(input.status, 'resolved');
            candidate.figureReview = { status: input.status, note: input.note };
            candidate.revision = 3;
            body = { candidate };
          }
          if (url.pathname.endsWith('/question-candidates/draft/figure-region')) {
            const input = route.request().postDataJSON();
            assert.equal(input.revision, 7); assert.equal(input.page, 1);
            assert.equal(input.sourceSha256, crypto.createHash('sha256').update(pdf()).digest('hex'));
            assert.deepEqual(input.rect, [0.1, 0.1, 0.9, 0.5]);
            candidate.figureRegion = { ...input, coordinateSpace: 'rendered-page-normalized' };
            candidate.figureReview = { status: 'missing', note: 'Figure is not yet attached for students.' }; candidate.revision = 8;
            body = { candidate };
          }
          if (url.pathname.endsWith(`/paper/${id}/source`)) {
            assert.equal(route.request().headers().authorization, 'Bearer fixture-token-not-real'); sourceRequests++;
            return route.fulfill({ contentType: 'application/pdf', headers: { 'access-control-expose-headers': 'X-Source-Sha256', 'x-source-sha256': crypto.createHash('sha256').update(pdf()).digest('hex') }, body: pdf() });
          }
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        }
        if (url.origin === origin || url.protocol === 'blob:') return route.continue();
        return route.abort();
      });
      await page.goto(origin + '/admin/question-extraction');
      await page.getByRole('button', { name: 'Add questions manually / review drafts' }).click();
      await page.getByRole('button', { name: 'Order published questions' }).click();
      const orderPanel = page.getByRole('region', { name: 'Published question order' });
      await orderPanel.getByRole('button', { name: 'Move question 1 at position 1 down' }).click();
      assert.match(await orderPanel.getByRole('listitem').first().textContent(), /Compare segmentation/);
      await orderPanel.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/question-order-${width}.png` });
      await orderPanel.getByRole('button', { name: 'Save question order' }).click();
      await orderPanel.getByText('Question order saved.', { exact: true }).waitFor();
      await orderPanel.getByRole('button', { name: 'Reload order' }).click();
      await orderPanel.getByRole('button', { name: 'Move question 2 at position 1 down' }).waitFor();
      await page.getByRole('button', { name: 'Order published questions' }).click();
      await page.getByRole('button', { name: 'Review history (2)', exact: true }).click();
      await page.getByText('Compare saved correction', { exact: true }).click();
      const history = page.getByRole('region', { name: 'Review history for question 2' });
      await history.getByText('Review status: pending → approved', { exact: true }).waitFor();
      assert.equal(await history.getByRole('region', { name: 'After correction' }).locator('dd').nth(1).textContent(), candidate.payload.questionText);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await history.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.cache/candidate-history-${width}.png` });
      await page.getByRole('button', { name: 'Hide review history (2)', exact: true }).click();
      await page.getByRole('button', { name: 'View question in PDF' }).click();
      await page.locator('.document-page-canvas[data-rendered="true"] canvas[aria-label="Original paper, page 1"]').waitFor();
      await page.getByText('Page text (accessibility)').click();
      await page.getByText('Q2(i) Find the derivative of x squared.', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Previous page', exact: true }).isDisabled(), true);
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
      await page.locator('.document-page-canvas[data-rendered="true"] canvas[aria-label="Original paper, page 2"]').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Next page', exact: true }).isDisabled(), true);
      await page.getByLabel('PDF page', { exact: true }).fill('3');
      await page.getByRole('button', { name: 'Go to page', exact: true }).click();
      await page.getByText('Enter a whole page number from 1 to 2.', { exact: true }).waitFor();
      await page.getByLabel('PDF page', { exact: true }).fill('1');
      await page.getByLabel('PDF page', { exact: true }).press('Enter');
      await page.locator('.document-page-canvas[data-rendered="true"] canvas[aria-label="Original paper, page 1"]').waitFor();
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
      await page.locator('.document-page-canvas[data-rendered="true"] canvas[aria-label="Original paper, page 2"]').waitFor();
      await page.getByRole('button', { name: 'View question in PDF', exact: true }).click();
      await page.locator('.document-page-canvas[data-rendered="true"] canvas[aria-label="Original paper, page 1"]').waitFor();
      assert.equal(await page.getByLabel('PDF page', { exact: true }).inputValue(), '1');
      assert.equal(sourceRequests, 1, 'Page navigation must reuse the authorized PDF fetch');
      await page.getByRole('button', { name: 'View last source page' }).click();
      await page.locator('.document-page-canvas[data-rendered="true"] canvas[aria-label="Original paper, page 2"]').waitFor();
      await page.getByText('Page text (accessibility)').click();
      await page.getByText('Q2(ii) Explain the result.', { exact: true }).waitFor();
      const inkPixels = await page.locator('.document-page-canvas canvas').evaluate(canvas => {
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] < 120 && data[i + 1] < 120 && data[i + 2] < 120) count++;
        return count;
      });
      assert.ok(inkPixels > 100, 'The original PDF must have visible text pixels');
      const box = page.locator('.document-region-box');
      await box.waitFor();
      const alignment = await box.evaluate(element => {
        const box = element.getBoundingClientRect(), canvas = document.querySelector('.document-page-canvas canvas').getBoundingClientRect();
        return { left: (box.left - canvas.left) / canvas.width, top: (box.top - canvas.top) / canvas.height, width: box.width / canvas.width };
      });
      assert.ok(Math.abs(alignment.left - 18 / 400) < 0.002);
      assert.ok(Math.abs(alignment.top - 44 / 500) < 0.002);
      assert.ok(Math.abs(alignment.width - 292 / 400) < 0.002);
      await page.getByRole('checkbox', { name: /Highlight 1 source regions/ }).uncheck();
      await box.waitFor({ state: 'detached' });
      await page.getByRole('checkbox', { name: /Highlight 1 source regions/ }).check();
      assert.equal(sourceRequests, 1);
      const layout = await page.evaluate(() => {
        const content = document.querySelector('.document-review-content').getBoundingClientRect();
        const source = document.querySelector('.document-source').getBoundingClientRect();
        return { overflow: document.documentElement.scrollWidth > innerWidth, content: { x: content.x, y: content.y, right: content.right, bottom: content.bottom }, source: { x: source.x, y: source.y } };
      });
      assert.equal(layout.overflow, false, JSON.stringify(layout));
      if (width > 900) assert.ok(layout.source.x >= layout.content.right);
      else assert.ok(layout.source.y >= layout.content.bottom);
      await page.locator('.document-source').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.cache/document-review-${width}.png` });
      await page.getByRole('button', { name: 'Close PDF preview' }).click();
      await page.locator('.document-page-canvas').waitFor({ state: 'detached' });
      assert.equal(await page.locator('.document-page-canvas').count(), 0);
      await page.getByRole('button', { name: 'View question in PDF' }).click();
      await page.locator('.document-page-canvas[data-rendered="true"] canvas[aria-label="Original paper, page 1"]').waitFor();
      assert.equal(sourceRequests, 2, 'Reopening should fetch an authorized fresh copy');
      candidate.reviewStatus = 'pending'; candidate.revision = 2;
      candidate.payload.validationIssues.push('MISSING_FIGURE');
      await page.reload();
      await page.getByRole('button', { name: 'Add questions manually / review drafts' }).click();
      await page.getByText('Missing figure — publication blocked', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Approve and publish' }).isDisabled(), true);
      const note = page.getByLabel('Figure review note');
      await note.fill('Original PDF checked: the student must draw the figure; no supplied image is required.');
      await note.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/figure-review-${width}.png` });
      await page.getByRole('button', { name: 'Record as resolved' }).click();
      await page.getByText('Figure / diagram review — resolved', { exact: true }).click();
      await page.getByText(/Last decision: resolved/).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Approve and publish' }).isEnabled(), true);
      extraDrafts = [{ ...candidate, _id: 'draft-two', revision: 0, payload: { ...candidate.payload, questionNumber: '2(iii)', questionText: '(iii) State the assumptions used.' } }];
      await page.reload();
      await page.getByRole('button', { name: 'Add questions manually / review drafts' }).click();
      await page.getByText('Combine separated subparts', { exact: true }).click();
      await page.getByLabel('First draft', { exact: true }).selectOption('draft');
      await page.getByLabel('Second draft', { exact: true }).selectOption('draft-two');
      await page.getByLabel('Combined question number').fill('2');
      const preview = page.getByRole('region', { name: 'Combined question preview' });
      assert.equal(await preview.locator('p').first().textContent(), candidate.payload.questionText + '\n\n' + extraDrafts[0].payload.questionText);
      await preview.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/candidate-merge-${width}.png` });
      await page.getByRole('button', { name: 'Save combined draft for review' }).click();
      await page.getByText('Combined draft saved for review. Original drafts remain in history. Nothing has been published.', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Approve and publish' }).count(), 1);
      await page.getByText('Separate wrongly combined questions', { exact: true }).click();
      const splitText = page.getByLabel('Saved text — place split cursor');
      await splitText.evaluate(element => { const offset = element.value.indexOf('(iii)'); element.focus(); element.setSelectionRange(offset, offset); });
      await page.getByRole('button', { name: 'Preview split at cursor' }).click();
      await page.getByLabel('Question 1 number', { exact: true }).fill('2');
      await page.getByLabel('Question 2 number', { exact: true }).fill('3');
      const splitPreview = page.getByRole('region', { name: 'Split question 1 preview' });
      const firstText = await splitPreview.locator('p').textContent();
      const secondText = await page.getByRole('region', { name: 'Split question 2 preview' }).locator('p').textContent();
      assert.equal(firstText + secondText, combinedDraft.payload.questionText);
      await splitPreview.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/candidate-split-${width}.png` });
      await page.getByRole('button', { name: 'Save two drafts for review' }).click();
      await page.getByText('Two drafts saved for review. The original remains in history. Nothing has been published.', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Approve and publish' }).count(), 2);
      extraDrafts = []; combinedDraft = null; candidate.reviewStatus = 'pending'; candidate.revision = 7;
      await page.reload();
      await page.getByRole('button', { name: 'Add questions manually / review drafts' }).click();
      await page.getByRole('button', { name: 'View question in PDF', exact: true }).click();
      await page.locator('.document-page-canvas[data-rendered="true"] canvas').waitFor();
      await page.getByRole('button', { name: 'Mark a figure region' }).click();
      await page.getByLabel('Figure caption', { exact: true }).fill('Diagram and labels');
      await page.locator('.document-figure-region').waitFor();
      const regionBox = await page.locator('.document-figure-region').evaluate(element => {
        const box = element.getBoundingClientRect(), canvas = document.querySelector('.document-page-canvas canvas').getBoundingClientRect();
        return { x: (box.x - canvas.x) / canvas.width, width: box.width / canvas.width };
      });
      assert.ok(Math.abs(regionBox.x - 0.1) < 0.002); assert.ok(Math.abs(regionBox.width - 0.8) < 0.002);
      await page.getByRole('region', { name: 'Figure source region' }).scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/figure-region-${width}.png` });
      await page.getByRole('button', { name: 'Save source region for review' }).click();
      await page.getByText('Source region saved for admin review. The required figure is not yet attached for students.', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Approve and publish' }).isDisabled(), true);
      await page.getByRole('button', { name: 'Mark a figure region' }).click();
      assert.equal(await page.getByLabel('Figure caption', { exact: true }).inputValue(), 'Diagram and labels');
      await page.waitForFunction(() => document.querySelector('.document-figure-crop canvas')?.width > 0);
      const cropCheck = await page.evaluate(() => {
        const source = document.querySelector('.document-page-canvas canvas');
        const crop = document.querySelector('.document-figure-crop canvas');
        const x = Math.floor(source.width * .1), y = Math.floor(source.height * .1);
        const expected = source.getContext('2d').getImageData(x, y, crop.width, crop.height).data;
        const actual = crop.getContext('2d').getImageData(0, 0, crop.width, crop.height).data;
        return { matches: actual.every((value, i) => value === expected[i]), width: crop.width,
          expectedWidth: Math.ceil(source.width * .9) - x };
      });
      assert.equal(cropCheck.matches, true); assert.equal(cropCheck.width, cropCheck.expectedWidth);
      await page.locator('.document-figure-crop').scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/figure-crop-${width}.png` });
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
      assert.equal(await page.locator('.document-figure-crop').count(), 0);
      await page.getByRole('button', { name: 'Previous page', exact: true }).click();
      await page.locator('.document-figure-crop').waitFor();
      const storedPng = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = 200; canvas.height = 80;
        const context = canvas.getContext('2d'); context.fillStyle = '#00838d'; context.fillRect(0, 0, 200, 80);
        return canvas.toDataURL('image/png').split(',')[1];
      });
      await page.route('**/api/admin/question-candidates/draft/figure-attachment', async route => {
        assert.deepEqual(route.request().postDataJSON(), { revision: candidate.revision });
        candidate.figureAttachment = { publicId: 'private-fixture-id', width: 640, height: 400 };
        candidate.figureReview = { status: 'missing', note: 'Private fixture saved for review.' };
        candidate.revision++;
        await route.fulfill({ json: { candidate } });
      });
      await page.getByRole('button', { name: 'Generate private figure image', exact: true }).click();
      await page.getByText('Private figure image saved for review. Nothing has been published.', { exact: true }).waitFor();
      await page.route('**/api/admin/question-candidates/draft/figure-attachment?revision=*', async route => {
        assert.equal(new URL(route.request().url()).searchParams.get('revision'), String(candidate.revision));
        await route.fulfill({ contentType: 'image/png', body: Buffer.from(storedPng, 'base64') });
      });
      await page.getByRole('button', { name: 'View stored image', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('section[aria-label="Stored figure image"] img')?.naturalWidth === 200);
      assert.equal(await page.getByRole('button', { name: 'Approve and publish' }).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: 'Record as resolved' }).isDisabled(), true);
      await page.getByRole('button', { name: 'Regenerate private figure image' }).scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/private-figure-${width}.png` });
      await page.getByRole('button', { name: 'Hide stored image', exact: true }).click();
      assert.equal(await page.locator('section[aria-label="Stored figure image"] img').count(), 0);
      await page.route('**/api/admin/question-candidates/draft/figure-image-approval', async route => {
        assert.deepEqual(route.request().postDataJSON(), { revision: candidate.revision, confirmedComplete: true, note: 'All labels checked.' });
        candidate.revision++; candidate.figureApprovalCurrent = true; candidate.figureReview = { status: 'resolved' };
        await route.fulfill({ json: { candidate } });
      });
      await page.getByRole('button', { name: 'View stored image', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('section[aria-label="Stored figure image"] img')?.naturalWidth === 200);
      assert.equal(await page.getByRole('button', { name: 'Confirm image review' }).isDisabled(), true);
      await page.getByRole('checkbox', { name: 'I checked the diagram and all labels against the original PDF.' }).check();
      await page.getByLabel('Image review note', { exact: true }).fill('All labels checked.');
      await page.getByRole('button', { name: 'Confirm image review' }).scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.cache/figure-approval-${width}.png` });
      await page.getByRole('button', { name: 'Confirm image review' }).click();
      await page.getByText('Image review recorded for this version. Review the complete question before approving publication.', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Approve and publish' }).isDisabled(), false);
      candidate.reviewStatus = 'approved'; delete candidate.figureReview; delete candidate.figureRegion; delete candidate.figureAttachment; delete candidate.figureApprovalCurrent;
      candidate.payload.validationIssues = ['formula_needs_review'];
      assert.deepEqual(errors, []);
      results.push({ width, sourceRequests, inkPixels, layout, errors });
      await page.route(`**/api/questions/${id}`, route => route.fulfill({ json: {
        question: { _id: id, questionLabel: 'Q2', subject: 'Mathematics', questionText: 'Explain the diagram and its labels.',
          figure: { questionId: id, sha256: 'a'.repeat(64), caption: 'Reviewed diagram', width: 200, height: 80 } }, paper: null, relatedQuestions: [],
      } }));
      await page.route(`**/api/questions/${id}/figure?*`, route => route.fulfill({ contentType: 'image/png', body: Buffer.from(storedPng, 'base64') }));
      await page.goto(origin + `/questions/${id}`);
      await page.getByAltText('Reviewed diagram', { exact: true }).scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.querySelector('.question-figure img')?.naturalWidth === 200);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `.cache/published-figure-${width}.png` });
      await page.close();
    }
    fs.writeFileSync('.cache/document-review-browser-results.json', JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results));
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
