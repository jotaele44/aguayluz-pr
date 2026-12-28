import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
const layout=readFileSync(new URL('../src/components/layout/DashboardLayout.jsx',import.meta.url),'utf8');
const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
test('layout places the Home brand inside existing navigation chrome and preserves inert mobile lockout',()=>{
 assert.match(app,/<Route path="\/" element=\{<OverviewPage/);
 assert.match(layout,/<div\s+inert=\{covered\}[\s\S]*?<HomeBrand brandMark=\{brandMark\} \/>/);
 assert.match(layout,/import HomeBrand from ['"]\.\/HomeBrand\.js['"]/);
});
test('real component renders a semantic link to the existing root and the intended title',async()=>{
 const {default:HomeBrand}=await import('../src/components/layout/HomeBrand.js');
 const html=renderToStaticMarkup(React.createElement(MemoryRouter,{initialEntries:['/fixture']},React.createElement(HomeBrand,{brandMark:'/icon.png'})));
 assert.match(html,/<a[^>]*data-prii-home[^>]*aria-label="Home"[^>]*href="\/"[^>]*>/);
 assert.match(html,/<img[^>]*alt=""[^>]*aria-hidden="true"/);
 assert.match(html,/>AguaYLuz<\/span>/);
});
