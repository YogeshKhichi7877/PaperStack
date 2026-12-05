import React from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import QuestionFigure from './QuestionFigure';
const question={_id:'507f1f77bcf86cd799439011',figure:{sha256:'a'.repeat(64),caption:'Circuit'}};
test('student diagram uses question endpoint, never a supplied storage URL',()=>{
  render(<QuestionFigure question={{...question,figure:{...question.figure,publicId:'secret',url:'https://unsafe.example'}}}/>);
  expect(screen.getByAltText('Circuit').getAttribute('src')).toContain(`/api/questions/${question._id}/figure?version=`);
  expect(screen.getByAltText('Circuit').getAttribute('src')).not.toContain('secret');
});
test('missing image is explicit and can be retried',()=>{
  render(<QuestionFigure question={question}/>);fireEvent.error(screen.getByAltText('Circuit'));
  expect(screen.getByRole('alert')).toHaveTextContent('original paper before answering');fireEvent.click(screen.getByRole('button',{name:'Retry diagram'}));
  expect(screen.getByAltText('Circuit').getAttribute('src')).toContain('retry=1');
});
