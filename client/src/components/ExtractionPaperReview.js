
import PaperDetailsCorrection from './PaperDetailsCorrection';
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';
import QuestionText from './QuestionText';
import QuestionFigure from './QuestionFigure';
import StoredFigurePreview from './StoredFigurePreview';
import CandidateFigureReview from './CandidateFigureReview';
import {
  publicationBlock,
  sourceOrder
} from './extractionReviewState';

const Source = lazy(() => import('./DocumentSourcePreview'));

const root = `${API_URL}/api/admin/question-candidates`;

const blank = () => ({
  questionNumber: '',
  questionText: '',
  marks: '',
  pageStart: '',
  pageEnd: ''
});

export default function ExtractionPaperReview({
  paper,
  published = false,
  onChanged,
  onClose,
  onPublished
}) {
  const [items, setItems] = useState([]);
  const [permissions, setPermissions] = useState(null);

  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);

  const [form, setForm] = useState(null);
  const [editing, setEditing] = useState(null);

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const [details, setDetails] = useState({});
  const [duplicate, setDuplicate] = useState(null);

  // Tracks the exact diagram revision displayed to the admin.
  const [previewedFigure, setPreviewedFigure] = useState(null);

  const figurePreviewRef = useRef(null);
  const lock = useRef(false);

  // Load candidates from the backend.
  const load = useCallback(async () => {
    const { data } = await axios.get(
      `${root}/paper/${paper._id}`,
      { headers: adminHeader() }
    );

    const rows = (data.candidates || []).sort(sourceOrder);

    setItems(rows);
    setPermissions(data.permissions);
    setLoaded(true);

    setSelected(
      current =>
        current ||
        rows.find(c => c.reviewStatus === 'pending')?._id ||
        null
    );

    onChanged(paper._id, rows);
  }, [paper._id, onChanged]);

  useEffect(() => {
    let live = true;

    load().catch(e => {
      if (live) {
        setError(
          e.response?.data?.error ||
          'Could not load drafts. Retry below.'
        );
      }
    });

    return () => {
      live = false;
    };
  }, [load]);

  const pending = items.filter(
    c => c.reviewStatus === 'pending'
  );

  const current =
    pending.find(c => c._id === selected) ||
    pending[0];

  const currentId = current?._id;
  const currentPage = current?.payload.pageStart;

  useEffect(() => {
    setDuplicate(null);

    if (currentId) {
      setPage(currentPage || 1);
    }
  }, [currentId, currentPage]);

  // Prevent multiple simultaneous mutations.
  const run = async action => {
    if (lock.current) return;

    lock.current = true;
    setBusy(true);
    setError('');

    try {
      await action();
    } catch (e) {
      if (
        e.response?.data?.code ===
        'QUESTION_ALREADY_EXISTS'
      ) {
        setDuplicate(
          e.response.data.existingQuestion
        );
      }

      setError(
        e.response?.data?.error ||
        e.message ||
        'Save failed. Your edits have been retained.'
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  // Apply only the candidate returned by the server.
  const apply = candidate => {
    if (!candidate?._id) {
      throw new Error(
        'The server did not return the saved draft. Reload before continuing.'
      );
    }

    const next = items
      .map(c =>
        c._id === candidate._id ? candidate : c
      )
      .sort(sourceOrder);

    setItems(next);
    onChanged(paper._id, next);

    if (candidate.reviewStatus !== 'pending') {
      setSelected(
        next.find(
          c => c.reviewStatus === 'pending'
        )?._id || null
      );
    }
  };

  // Existing candidate API.
  const post = async (path, input) => {
    const { data } = await axios.post(
      `${root}/${path}`,
      input,
      { headers: adminHeader() }
    );

    apply(data.candidate);

    return data.candidate;
  };

  // Edit an existing question or add a missing question.
  const save = event => {
    event.preventDefault();

    run(async () => {
      const question = { ...form };

      ['marks', 'pageStart', 'pageEnd'].forEach(key => {
        question[key] =
          form[key] === ''
            ? null
            : Number(form[key]);
      });

      if (editing) {
        const { data } = await axios.patch(
          `${root}/${editing._id}`,
          {
            revision: editing.revision,
            question
          },
          { headers: adminHeader() }
        );

        apply(data.candidate);
      } else {
        const { data } = await axios.post(
          `${root}/paper/${paper._id}/manual`,
          { questions: [question] },
          { headers: adminHeader() }
        );

        if (!Array.isArray(data.candidates)) {
          throw new Error(
            'Saved draft response missing. Reload before adding again.'
          );
        }

        const next = [
          ...items,
          ...data.candidates
        ].sort(sourceOrder);

        setItems(next);
        onChanged(paper._id, next);
        setSelected(data.candidates[0]?._id);
      }

      setForm(null);
      setEditing(null);
      setPreviewedFigure(null);
    });
  };

  // Existing source display permission.
  const canShow =
    permissions?.allowOriginalDisplay &&
    (
      !permissions.permissionExpiresAt ||
      Date.parse(permissions.permissionExpiresAt) >
        Date.now()
    );

  // Existing publication restrictions remain enforced.
  const block = current
    ? publicationBlock(current, permissions, paper)
    : '';

  const hasAttachedFigure = Boolean(
    current?.figureAttachment?.publicId
  );

  // A new revision or replacement diagram requires a new preview.
  const figureKey = hasAttachedFigure
    ? [
        current._id,
        current.revision,
        current.figureAttachment.publicId,
        current.figureAttachment.sha256 || ''
      ].join(':')
    : null;

  const figurePreviewReady =
    hasAttachedFigure &&
    previewedFigure === figureKey;

  // The separate diagram approval is handled by the
  // Accept & publish action instead of another checkbox.
  const canApproveAttachedFigure =
    hasAttachedFigure &&
    block === 'Diagram needs review';

  const otherPublicationBlock =
    canApproveAttachedFigure ? '' : block;

  const canPublish = Boolean(
    current &&
    !busy &&
    !otherPublicationBlock &&
    (
      !hasAttachedFigure ||
      figurePreviewReady
    )
  );

  // One-click diagram approval and question publication.
  const acceptAndPublish = () => {
    if (!current || !canPublish) return;

    run(async () => {
      const candidate = current;

      // Recheck the displayed image before approving.
      if (hasAttachedFigure) {
        const image =
          figurePreviewRef.current?.querySelector('img');

        if (
          !image ||
          !image.complete ||
          image.naturalWidth === 0 ||
          previewedFigure !== figureKey
        ) {
          setPreviewedFigure(null);

          throw new Error(
            'Open and inspect the attached diagram before publishing.'
          );
        }
      }

      let revision = candidate.revision;

      try {
        // Approve the stored diagram using the existing API.
        if (canApproveAttachedFigure) {
          const { data } = await axios.post(
            `${root}/${candidate._id}/figure-image-approval`,
            {
              revision: candidate.revision,
              confirmedComplete: true,
              note: 'Diagram inspected during final question approval.'
            },
            { headers: adminHeader() }
          );

          const approved = data.candidate;

          if (
            !approved?._id ||
            String(approved._id) !== String(candidate._id) ||
            !Number.isInteger(approved.revision) ||
            approved.revision <= candidate.revision ||
            approved.reviewStatus !== 'pending'
          ) {
            throw new Error(
              'Diagram approval response is invalid. Reload and retry.'
            );
          }

          // The backend increments the revision after approval.
          revision = approved.revision;
        }

        // Publish using the latest saved revision.
        await post(`${candidate._id}/review`, {
          action: 'approve',
          revision
        });

        setPreviewedFigure(null);
      } catch (e) {
        // If one request succeeds but the next fails,
        // restore the authoritative saved state.
        setPreviewedFigure(null);

        try {
          await load();
        } catch {
          // Preserve the original API error.
        }

        throw e;
      }
    });
  };

  return (
    <section
      className="ex-review"
      aria-label={`Review ${paper.title}`}
    >
      <header className="ex-review-heading">
        <div>
          <button
            disabled={busy || !!form}
            onClick={onClose}
          >
            ← All papers
          </button>

          <h2>{paper.title}</h2>

          <p>
            {paper.subject} · {paper.examType} {paper.year}
          </p>
        </div>

        <div>
          <strong>
            {pending.length} pending ·{' '}
            {(paper.acceptedQuestions || []).length} published
          </strong>

          <progress
            max={Math.max(1, items.length)}
            value={items.length - pending.length}
            aria-label="Review progress"
          />
        </div>
      </header>

      <PaperDetailsCorrection
        paperId={paper._id}
        onSaved={() => {
          setError('');

          load().catch(() =>
            setError('Could not refresh paper.')
          );
        }}
      />

      {error && (
        <div role="alert">
          {error}

          {!loaded && (
            <button onClick={() => run(load)}>
              Retry drafts
            </button>
          )}
        </div>
      )}

      {!loaded ? (
        <p role="status">Loading questions…</p>
      ) : (
        <div className="ex-compare">
          <div className="ex-draft">
            {published ? (
              <>
                <h3>Published questions</h3>

                {(paper.acceptedQuestions || []).map(q => (
                  <details
                    key={q._id}
                    onToggle={async e => {
                      if (
                        !e.currentTarget.open ||
                        details[q._id]
                      ) {
                        return;
                      }

                      try {
                        const { data } = await axios.get(
                          `${API_URL}/api/questions/${q._id}`
                        );

                        setDetails(old => ({
                          ...old,
                          [q._id]: data.question
                        }));
                      } catch {
                        setError(
                          'Could not load published diagrams. Close and reopen the question to retry.'
                        );
                      }
                    }}
                  >
                    <summary>
                      Question {q.questionNumber}
                    </summary>

                    <QuestionText>
                      {q.questionText}
                    </QuestionText>

                    <QuestionFigure
                      question={details[q._id]}
                    />
                  </details>
                ))}
              </>
            ) : (
              <>
                <div className="ex-actions">
                  <label>
                    Pending question

                    <select
                      disabled={busy || !!form}
                      value={current?._id || ''}
                      onChange={e => {
                        setPreviewedFigure(null);
                        setSelected(e.target.value);
                      }}
                    >
                      {pending.map(c => (
                        <option
                          key={c._id}
                          value={c._id}
                        >
                          Q{c.payload.questionNumber}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    disabled={busy || !!form}
                    onClick={() => {
                      setPreviewedFigure(null);
                      setEditing(null);
                      setForm(blank());
                    }}
                  >
                    Add question
                  </button>
                </div>

                {form ? (
                  <form onSubmit={save}>
                    <fieldset disabled={busy}>
                      <legend>
                        {editing
                          ? 'Edit question'
                          : 'Add question'}
                      </legend>

                      <label>
                        Question number

                        <input
                          required
                          value={form.questionNumber}
                          maxLength={30}
                          onChange={e =>
                            setForm({
                              ...form,
                              questionNumber: e.target.value
                            })
                          }
                        />
                      </label>

                      <label>
                        Full question and subparts

                        <textarea
                          required
                          rows={12}
                          maxLength={30000}
                          value={form.questionText}
                          onChange={e =>
                            setForm({
                              ...form,
                              questionText: e.target.value
                            })
                          }
                        />
                      </label>

                      <div className="ex-fields">
                        {[
                          'marks',
                          'pageStart',
                          'pageEnd'
                        ].map(key => (
                          <label key={key}>
                            {{
                              marks: 'Marks',
                              pageStart: 'First page',
                              pageEnd: 'Last page'
                            }[key]}

                            <input
                              type="number"
                              min={key === 'marks' ? 0 : 1}
                              step={
                                key === 'marks'
                                  ? 'any'
                                  : 1
                              }
                              value={form[key]}
                              onChange={e =>
                                setForm({
                                  ...form,
                                  [key]: e.target.value
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>

                      <div className="ex-actions">
                        <button
                          className="ex-primary"
                          type="submit"
                        >
                          Save draft
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setForm(null);
                            setEditing(null);
                            setPreviewedFigure(null);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </fieldset>
                  </form>
                ) : current ? (
                  <article data-testid="active-draft">
                    <h3>
                      Question {current.payload.questionNumber}
                    </h3>

                    <QuestionText>
                      {current.payload.questionText}
                    </QuestionText>

                    {duplicate && (
                      <section aria-label="Existing question">
                        <h3>
                          Existing question{' '}
                          {duplicate.questionNumber}
                        </h3>

                        <p>
                          Status:{' '}
                          {duplicate.status || 'existing record'}.
                          This record has not been changed.
                        </p>

                        <QuestionText>
                          {duplicate.questionText}
                        </QuestionText>

                        <p>
                          If this is the same question, remove only
                          the pending duplicate below. If the draft
                          contains missing subparts or corrections,
                          keep it for review.
                        </p>

                        {hasAttachedFigure ? (
                          <p role="alert">
                            This draft has an attached diagram.
                            Keep it until its diagram and full
                            question have been reconciled with the
                            existing question; removing this draft
                            will not transfer the diagram.
                          </p>
                        ) : (
                          <button
                            disabled={busy}
                            onClick={() =>
                              run(() =>
                                post(`${current._id}/review`, {
                                  action: 'reject',
                                  revision: current.revision
                                })
                              )
                            }
                          >
                            Keep existing question · remove
                            duplicate draft
                          </button>
                        )}
                      </section>
                    )}

                    {current.payload.originalQuestionText &&
                      current.payload.originalQuestionText !==
                        current.payload.questionText && (
                        <details>
                          <summary>
                            Before AI proofreading
                          </summary>

                          <QuestionText>
                            {current.payload.originalQuestionText}
                          </QuestionText>
                        </details>
                      )}

                    {/* Diagram preview without extra checkbox. */}
                    {hasAttachedFigure && (
                      <section aria-label="Attached diagram">
                        <div
                          key={figureKey}
                          ref={figurePreviewRef}
                          onLoadCapture={event => {
                            if (
                              event.target.tagName === 'IMG' &&
                              event.target.naturalWidth > 0
                            ) {
                              setPreviewedFigure(figureKey);
                            }
                          }}
                          onErrorCapture={event => {
                            if (
                              event.target.tagName === 'IMG'
                            ) {
                              setPreviewedFigure(null);
                            }
                          }}
                          onClickCapture={event => {
                            if (
                              event.target.closest?.('button')
                            ) {
                              setPreviewedFigure(null);
                            }
                          }}
                        >
                          <StoredFigurePreview
                            simple
                            candidate={current}
                            busy={busy}
                          />
                        </div>

                        {figurePreviewReady ? (
                          <p
                            role="status"
                            style={{ color: '#087E8B' }}
                          >
                            ✓ Diagram attached. Compare it with
                            the original PDF before publishing.
                          </p>
                        ) : (
                          <p role="status">
                            Open and inspect the attached diagram
                            before publishing.
                          </p>
                        )}

                        <p>
                          To replace this diagram, crop its
                          replacement from the PDF.
                        </p>
                      </section>
                    )}

                    {/* Display genuine publication restrictions. */}
                    {otherPublicationBlock && (
                      <p className="ex-warning">
                        {otherPublicationBlock}
                      </p>
                    )}

                    {/* Preserve review for questions without
                        an attached image. */}
                    {block === 'Diagram needs review' &&
                      !hasAttachedFigure && (
                        <CandidateFigureReview
                          candidate={current}
                          busy={busy}
                          onSave={(status, note) =>
                            run(() =>
                              post(
                                `${current._id}/figure-review`,
                                {
                                  revision: current.revision,
                                  status,
                                  note
                                }
                              )
                            )
                          }
                        />
                      )}

                    <div className="ex-actions">
                      <button
                        disabled={busy}
                        onClick={() => {
                          setPreviewedFigure(null);
                          setEditing(current);

                          setForm(
                            Object.fromEntries(
                              Object.keys(blank()).map(key => [
                                key,
                                current.payload[key] ?? ''
                              ])
                            )
                          );
                        }}
                      >
                        Edit
                      </button>

                      <button
                        disabled={busy}
                        onClick={() =>
                          run(() =>
                            post(`${current._id}/review`, {
                              action: 'reject',
                              revision: current.revision
                            })
                          )
                        }
                      >
                        Delete draft
                      </button>

                      <button
                        className="ex-primary"
                        disabled={!canPublish}
                        onClick={acceptAndPublish}
                      >
                        {busy
                          ? 'Saving…'
                          : 'Accept & publish'}
                      </button>
                    </div>
                  </article>
                ) : (
                  <div className="ex-empty">
                    <h3>Review complete</h3>

                    <p>
                      No pending questions remain for this paper.
                    </p>

                    <button onClick={onPublished}>
                      View Published
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {canShow ? (
            <Suspense
              fallback={
                <p role="status">
                  Opening PDF viewer…
                </p>
              }
            >
              <Source
                paperId={paper._id}
                page={page}
                onPageChange={setPage}
                candidate={
                  published || form ? null : current
                }
                busy={busy}
                questionNumber={
                  current?.payload.questionNumber
                }
                regions={
                  current?.payload.sourceReferenceScope ===
                    'parent_candidate'
                    ? []
                    : current?.payload.sourceProvenance
                }
                onSaveRegion={input =>
                  run(async () => {
                    if (!current) return;

                    setPreviewedFigure(null);

                    const saved = await post(
                      `${current._id}/figure-region`,
                      input
                    );

                    await post(
                      `${current._id}/figure-attachment`,
                      {
                        revision: saved.revision
                      }
                    );
                  })
                }
              />
            </Suspense>
          ) : (
            <aside>
              <h3>Original paper</h3>

              <p>
                Source display permission is required.
                Check this paper in Maintenance.
              </p>
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
