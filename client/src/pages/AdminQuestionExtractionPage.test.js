import React from 'react';
import { render, screen } from '@testing-library/react';
import AdminQuestionExtractionPage from './AdminQuestionExtractionPage';
jest.mock('./ExtractionWorkspace', () => () => <div>Single extraction workflow</div>);
test('renders one workflow without the superseded dashboard', () => {
 render(<AdminQuestionExtractionPage />);
 expect(screen.getAllByText('Single extraction workflow')).toHaveLength(1);
 expect(screen.queryByText('Batch imports and diagnostics')).not.toBeInTheDocument();
});
