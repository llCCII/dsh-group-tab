import test from 'node:test';
import assert from 'node:assert/strict';
import { boardTasks } from '../client/office.js';
import { officeElapsed } from '../client/dumate-scene/src/scene.mjs';
test('long office titles preserve variant boundaries; technical noise and wrong room stay hidden',()=>{
 const input='新版B：静态1冒险的延时辨析与冗余项验证实验设计 旧版A：静态1冒险的延时辨析与冗余项验证实验设计 调度两版实跑，同稿盲评与返修';
 const task={id:'example',title:input,ownerId:'child',state:'执行中',root:'same'};
 assert.deepEqual(boardTasks([],{root:'same',tasks:[task]},'same'),[input.replace(' 旧版','\n旧版')]);
 assert.deepEqual(boardTasks([],{root:'other',tasks:[task]},'same'),[]);
 assert.deepEqual(boardTasks([],{root:'same',blind:true,tasks:[task]},'same'),[]);
 assert.deepEqual(boardTasks([],{root:'same',tasks:[{...task,title:'读取 D:/private/report.md'}]},'same'),[]);
});
test('elapsed requires true timestamps; completion does not keep incrementing',()=>{
 assert.equal(officeElapsed({status:'running',started:1000},62000),'已工作 1分1秒');
 assert.equal(officeElapsed({status:'ended',elapsed:2500},100000),'上轮 2秒');
 assert.equal(officeElapsed({status:'unknown',elapsed:2500},100000),'');
 assert.equal(officeElapsed({status:'running',started:123456},1000),'');
 assert.equal(officeElapsed({status:'running',started:null},1000),'');
});