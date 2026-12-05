import React, { useState } from 'react';
import { API_URL } from '../config/appConfig';

export default function QuestionFigure({ question }) {
  const [error, setError] = useState(false), [attempt, setAttempt] = useState(0);
  const figure = question?.figure;
  const id = figure?.questionId || question?.sourceQuestionId || question?._id;
  if (!figure || !/^[a-f\d]{24}$/i.test(String(id || '')) || !/^[a-f0-9]{64}$/.test(figure.sha256 || '')) return null;
  return <span className="question-figure" style={{ display: 'block', margin: '12px 0', maxWidth: '100%' }}>
    {error ? <span role="alert">The diagram could not be loaded. Please retry or open the original paper before answering. <button type="button" onClick={() => { setError(false); setAttempt(value => value + 1); }}>Retry diagram</button></span>
      : <img key={attempt} src={`${API_URL}/api/questions/${id}/figure?version=${figure.sha256}&retry=${attempt}`} alt={figure.caption || 'Question diagram'}
        loading="lazy" style={{ display: 'block', maxWidth: '100%', height: 'auto' }} onError={() => setError(true)} />}
    {figure.caption && <small style={{ display: 'block' }}>{figure.caption}</small>}
  </span>;
}
