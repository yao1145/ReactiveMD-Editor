import {expect,it} from 'vitest';
import {isSourceRange, SourceCoordinates} from '../src/codemirror/source-coordinates';

const BOM = String.fromCharCode(0xfeff);

it('preflights raw UTF-16 before mapping a jump, fix or diagnostic to CM',()=>{
  const source='中文🧾\r\nx';
  expect(isSourceRange(source,{start:2,end:4})).toBe(true);
  expect(isSourceRange(source,{start:6,end:7})).toBe(true);
  expect(isSourceRange(source,{start:7,end:7})).toBe(true);
  for(const invalid of [-1,0.5,NaN,3,5,8,Infinity]){
    expect(isSourceRange(source,{start:invalid,end:7})).toBe(false);
    expect(isSourceRange(source,{start:0,end:invalid})).toBe(false);
  }
  expect(isSourceRange(source,{start:6,end:4})).toBe(false);
});

it.each(['','text','a\nb','a\r\nb','a\rb',BOM+'😀\r\nx\ny\rz'])('maps original UTF16 positions for %j',source=>{
  const map=new SourceCoordinates(source);
  expect(map.text).toBe(source.replace(/\r\n?/g,'\n'));
  for(let view=0;view<=map.text.length;view++)expect(map.toView(map.toSource(view))).toBe(view);
  expect(map.toSource(-20)).toBe(0);expect(map.toSource(1e9)).toBe(source.length);
  expect(map.toView(1e9)).toBe(map.text.length);
});
it('uses a left bias inside CRLF and retains BOM/emoji',()=>{
  const map=new SourceCoordinates(BOM+'😀\r\nx');
  expect(map.toView(3)).toBe(3);expect(map.toView(4)).toBe(3);expect(map.toView(5)).toBe(4);
  expect(map.toSource(4)).toBe(5);
});
it('preserves untouched mixed line endings and returns original-source edits',()=>{
  const map=new SourceCoordinates('a\r\nb\nc\rd');
  expect(map.preferredLineBreak).toBe('\r\n');
  expect(map.apply([{from:2,to:3,insert:'B\nX'},{from:6,to:7,insert:'D'}])).toEqual({
    source:'a\r\nB\r\nX\nc\rD',changes:[{from:3,to:4,insert:'B\r\nX'},{from:7,to:8,insert:'D'}],
  });
});
it('deletes complete CRLF breaks, and orders same-position insertions',()=>{
  expect(new SourceCoordinates('a\r\nb').apply([{from:1,to:2,insert:''}]).source).toBe('ab');
  expect(new SourceCoordinates('').apply([{from:0,to:0,insert:'a'},{from:0,to:0,insert:'b'}]).source).toBe('ab');
});
it.each([{changes:[{from:-1,to:1,insert:''}]},{changes:[{from:0,to:20,insert:''}]},{changes:[{from:0.5,to:1,insert:''}]},
  {changes:[{from:1,to:3,insert:''},{from:2,to:3,insert:''}]}])('rejects invalid edits %j',({changes})=>{
  expect(()=>new SourceCoordinates('abcd').apply(changes)).toThrow();
});
it('handles long LF and mixed files without changing preferred line endings or raw ranges',()=>{
  const body='中文 alphabet 😀 '.repeat(2500);
  const source=body+'\n'+body+'\r\n'+body+'\r';
  const mixed=new SourceCoordinates(source);
  expect(mixed.text).toBe(body+'\n'+body+'\n'+body+'\n');
  expect(mixed.preferredLineBreak).toBe('\n');
  const secondBreak=body.length*2+1;
  expect(mixed.toView(secondBreak+1)).toBe(secondBreak);
  expect(mixed.toSource(secondBreak+1)).toBe(secondBreak+2);
  expect(new SourceCoordinates(body+'\n','\r\n').preferredLineBreak).toBe('\r\n');
});
it('retains the preferred break after deleting the final newline',()=>{
  const original=new SourceCoordinates('a\r\nb');
  const next=new SourceCoordinates(original.apply([{from:1,to:2,insert:''}]).source,original.preferredLineBreak);
  expect(next.apply([{from:1,to:1,insert:'\n'}]).source).toBe('a\r\nb');
});
