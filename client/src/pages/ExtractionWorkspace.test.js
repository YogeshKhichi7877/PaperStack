import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import ExtractionWorkspace from './ExtractionWorkspace';
jest.mock('axios');
jest.mock('../components/ExtractionPaperReview', () => () => <div>Paper review</div>);
const paper=(id,title,pending=0)=>({_id:id,title,subject:'Maths',pendingCount:pending,acceptedQuestions:[],questionExtractionStatus:'not_started'});
beforeEach(()=>jest.resetAllMocks());
test('request failure is not shown as an empty collection',async()=>{
 axios.get.mockRejectedValue({response:{status:404}});render(<ExtractionWorkspace/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('backend');
 expect(screen.queryByText('No papers in this view.')).not.toBeInTheDocument();
});
test('queue submission is locked immediately and remains disabled when queued',async()=>{
 axios.get.mockResolvedValue({data:{papers:[paper('a','New exam')]}});
 let resolve;axios.post.mockReturnValue(new Promise(r=>{resolve=r;}));render(<ExtractionWorkspace/>);
 fireEvent.click(screen.getByRole('button',{name:/^Extract/}));
 const button=await screen.findByRole('button',{name:'Extract questions'});fireEvent.click(button);fireEvent.click(button);
 expect(axios.post).toHaveBeenCalledTimes(1);resolve({data:{job:{id:'job',status:'queued'}}});
 expect(await screen.findByRole('button',{name:'Queued'})).toBeDisabled();
});
test('subject approval includes filtered papers, isolates failures and retries still-pending failures',async()=>{
 const papers=[paper('a','Visible exam',1),paper('b','Hidden exam',1),{...paper('z','Other subject',1),subject:'Physics'}];
 const drafts={a:[{_id:'qa',revision:1,reviewStatus:'pending',payload:{questionNumber:'1'}}],b:[{_id:'qb',revision:1,reviewStatus:'pending',payload:{questionNumber:'1'}}]};
 axios.get.mockImplementation(async url=>url.endsWith('/workspace')?{data:{papers}}:{data:{candidates:drafts[url.split('/').pop()],permissions:{allowQuestionPublication:true,allowDerivedPractice:true}}});
 axios.post.mockImplementation(async url=>{if(url.includes('/qb/')) throw {response:{data:{error:'Temporary failure'}}};const c=drafts.a[0];c.reviewStatus='approved';c.publishedQuestionId='pub';return {data:{candidate:c}};});
 render(<ExtractionWorkspace/>);await screen.findByText('Visible exam');
 fireEvent.change(screen.getByRole('searchbox'),{target:{value:'Visible'}});
 fireEvent.click(screen.getByRole('button',{name:'Prepare subject approval'}));
 const accept=await screen.findByRole('button',{name:'Accept & publish all ready questions (2)'});
 expect(screen.getByText(/2 papers · 2 ready/)).toBeInTheDocument();fireEvent.click(accept);
 expect(await screen.findByText('1 published · 1 failed')).toBeInTheDocument();
 expect(axios.post).toHaveBeenCalledTimes(2);
 fireEvent.click(screen.getByRole('button',{name:'Recheck failed questions for retry'}));
 expect(await screen.findByRole('button',{name:'Accept & publish all ready questions (1)'})).toBeInTheDocument();
 expect(axios.get.mock.calls.some(([url])=>url.endsWith('/paper/z'))).toBe(false);
});
test('idle workspace does not keep polling',async()=>{
 jest.useFakeTimers();axios.get.mockResolvedValue({data:{papers:[]}});render(<ExtractionWorkspace/>);
 await waitFor(()=>expect(screen.getByText('No papers in this view.')).toBeInTheDocument());
 jest.advanceTimersByTime(30000);expect(axios.get).toHaveBeenCalledTimes(1);jest.useRealTimers();
});
