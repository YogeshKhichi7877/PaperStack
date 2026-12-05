import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import StoredFigurePreview from './StoredFigurePreview';
jest.mock('axios');
const candidate = { _id:'draft',revision:2,figureAttachment:{caption:'Circuit diagram'} };
beforeEach(()=>{jest.resetAllMocks();URL.createObjectURL=jest.fn(()=> 'blob:stored');URL.revokeObjectURL=jest.fn();});
test('loads only on request with admin headers and revision, then releases private bytes',async()=>{
  axios.get.mockResolvedValue({data:new Blob(['png'])});
  render(<StoredFigurePreview candidate={candidate}/>);
  expect(axios.get).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole('button',{name:'View stored image'}));
  expect(await screen.findByAltText('Circuit diagram')).toHaveAttribute('src','blob:stored');
  expect(axios.get.mock.calls[0][1].params).toEqual({revision:2});
  expect(axios.get.mock.calls[0][1].headers).toBeDefined();
  fireEvent.click(screen.getByRole('button',{name:'Hide stored image'}));
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:stored');
});
test('failure offers retry without retaining a failed image',async()=>{
  axios.get.mockRejectedValueOnce(new Error('Denied')).mockResolvedValueOnce({data:new Blob(['png'])});
  render(<StoredFigurePreview candidate={candidate}/>); fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
  fireEvent.click(screen.getByRole('button',{name:'Retry stored image'}));
  await waitFor(()=>expect(screen.getByAltText('Circuit diagram')).toBeInTheDocument());
});

test('image confirmation requires decoded image, explicit check and a review note',async()=>{
  axios.get.mockResolvedValue({data:new Blob(['png'])});const onApprove=jest.fn();
  render(<StoredFigurePreview candidate={{...candidate,reviewStatus:'pending'}} onApprove={onApprove}/>);
  fireEvent.click(screen.getByRole('button',{name:'View stored image'}));
  const img=await screen.findByAltText('Circuit diagram');
  expect(screen.queryByRole('button',{name:'Confirm image review'})).not.toBeInTheDocument();
  fireEvent.load(img);const button=screen.getByRole('button',{name:'Confirm image review'});
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.change(screen.getByLabelText('Image review note'),{target:{value:'All labels checked.'}});
  fireEvent.click(button);expect(onApprove).toHaveBeenCalledWith({revision:2,confirmedComplete:true,note:'All labels checked.'});
});
