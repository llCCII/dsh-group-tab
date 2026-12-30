// 局部作用域样式（全部 .dms- 前缀）。由 ensureStyle() 注入一次；同时作为 scene.css 文本交付。
export const SCENE_FONT_FAMILY = '"Microsoft YaHei","PingFang SC","Noto Sans SC","Hiragino Sans GB",sans-serif'
export const SCENE_CSS = `
.dms-root{position:relative;width:100%;font-family:${SCENE_FONT_FAMILY};color:#fff;line-height:1.25;-webkit-font-smoothing:antialiased;box-sizing:border-box}
.dms-root *,.dms-root *::before,.dms-root *::after{box-sizing:border-box}
.dms-waitlist{color:#e2eafb;background:#141a2c;padding:.4rem .6rem;font-size:13px}
.dms-waitlist__title{cursor:pointer}
.dms-waitlist__list{margin:.2rem 0;padding:0 .2rem;list-style:none;max-height:9rem;overflow:auto}
.dms-waitlist__item{font:inherit;color:inherit;background:#232f49;border:1px solid #6680a6;padding:4px 7px;margin:2px 0;text-align:left;cursor:pointer}
.dms-scroll{width:100%;overflow-x:auto;overflow-y:hidden;background:#141a2c;border-radius:4px;scrollbar-color:#4a587f #1a2036}
.dms-scroll::-webkit-scrollbar{height:8px}
.dms-scroll::-webkit-scrollbar-thumb{background:#4a587f;border-radius:4px}
.dms-frame{position:relative;width:100%;aspect-ratio:720/460;min-width:600px;overflow:hidden;background:#1a2036;user-select:none;-webkit-user-select:none;isolation:isolate}
.dms-static{position:absolute;inset:0;pointer-events:none}
.dms-static svg{display:block;width:100%;height:100%;shape-rendering:crispEdges}
.dms-actors,.dms-screens,.dms-fx,.dms-labels{position:absolute;inset:0;pointer-events:none}
.dms-screens{z-index:2}
.dms-labels{z-index:4}
.dms-fx{z-index:5}

/* 顶部工具条：仅图例与静音切换? 不展示统计卡 */
.dms-actor{position:absolute;transform:translate(-50%,-100%);display:block;margin:0;padding:0;border:0;background:transparent;cursor:pointer;line-height:0;z-index:1;font:inherit;color:inherit;border-radius:calc(3*var(--u))}
.dms-actor:focus-visible{outline:calc(2*var(--u)) solid #ffd35c;outline-offset:calc(1*var(--u))}
.dms-actor__sprite{display:block;width:100%;height:100%;overflow:visible}
.dms-actor__ghost{position:absolute;left:0;top:0;width:100%;height:100%;opacity:.3;display:block}
.dms-actor--petrified .dms-actor__sprite{filter:grayscale(1) brightness(1.12) contrast(.92)}
.dms-actor--gag .dms-actor__sprite{filter:none}

/* 气泡 */
.dms-bubble{position:absolute;pointer-events:auto;cursor:pointer;text-align:left;background:#fff8e6;color:#2a2233;border:calc(1.5*var(--u)) solid #2a2233;border-radius:calc(2*var(--u));padding:calc(3*var(--u)) calc(5*var(--u));font:inherit;font-size:1.08em;line-height:calc(16*var(--u));font-weight:500;box-shadow:0 calc(2*var(--u)) 0 rgba(10,10,25,.4);margin:0}
.dms-bubble::after{content:"";position:absolute;left:calc(8*var(--u));bottom:calc(-4*var(--u));width:calc(4*var(--u));height:calc(4*var(--u));background:#fff8e6;border-left:calc(1.5*var(--u)) solid #2a2233;border-bottom:calc(1.5*var(--u)) solid #2a2233}
.dms-bubble--flip::after{left:auto;right:calc(8*var(--u));border-left:0;border-right:calc(1.5*var(--u)) solid #2a2233}
.dms-bubble--return{background:#ffe3dd;border-color:#9e2f28;color:#5a1512}
.dms-bubble--return::after{background:#ffe3dd;border-color:#9e2f28}
.dms-bubble:focus-visible{outline:calc(2*var(--u)) solid #ffd35c;outline-offset:calc(2*var(--u))}
.dms-bubble:hover{background:#fffdf2}
.dms-bubble--return:hover{background:#ffefec}
.dms-bubble--pop{animation:dms-pop .18s steps(3)}
.dms-enc-bubble{box-sizing:border-box;z-index:11;border-radius:calc(5*var(--u));font-family:${SCENE_FONT_FAMILY};font-weight:500;font-kerning:normal;letter-spacing:normal}
.dms-enc-bubble::after{content:none}
.dms-enc-line{display:block;white-space:pre}
.dms-enc-action{display:block;white-space:nowrap;text-decoration:underline}
.dms-enc-bubble[data-board-encounter]{background:#e7f6e9;border-color:#24554d;color:#183f36}
.dms-enc-bubble[data-board-encounter]:hover{background:#f2fdf4}
.dms-enc-tail{width:100%;height:100%;position:absolute;inset:0;pointer-events:none;z-index:10}
.dms-enc-paper{position:absolute;transform:translate(-50%,-50%) rotate(-13deg);box-sizing:border-box;background:repeating-linear-gradient(#fff7ce 0 24%,#a68863 25% 31%);border:1px solid #644b3e;box-shadow:0 1px 2px #322533;pointer-events:none}
.dms-actor[data-encounter="receiver"][data-encounter-phase="speak"]{filter:drop-shadow(0 0 calc(3*var(--u)) #80e8cd)}
.dms-actor[data-encounter="receiver"][data-encounter-phase="transfer"]{filter:drop-shadow(0 0 calc(3*var(--u)) #ffd35c)}
.dms-typing{display:inline-block;letter-spacing:2px;margin-left:4px;animation:dms-dots 1.1s steps(3) infinite}
@keyframes dms-dots{from{clip-path:inset(0 66% 0 0)}to{clip-path:inset(0 -20% 0 0)}}
@keyframes dms-pop{0%{transform:scale(.82)}100%{transform:scale(1)}}

/* 名牌 / 进度 / 状态 */
.dms-actorlabel{position:absolute;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:calc(1*var(--u));pointer-events:none;white-space:nowrap}
.dms-prog{position:relative;width:calc(26*var(--u));height:calc(5*var(--u));background:rgba(8,10,22,.82);border:calc(1*var(--u)) solid #060812;overflow:hidden;image-rendering:pixelated}
.dms-prog__fill{position:absolute;left:0;top:0;bottom:0;background:#5cd08a;width:0}
.dms-prog--flow .dms-prog__fill{width:60%;background:repeating-linear-gradient(90deg,#5cd08a 0 calc(4*var(--u)),rgba(92,208,138,.28) calc(4*var(--u)) calc(8*var(--u)));animation:dms-flow .8s steps(4) infinite}
.dms-prog--paused .dms-prog__fill{width:100%;background:repeating-linear-gradient(90deg,#c9b26a 0 calc(4*var(--u)),transparent calc(4*var(--u)) calc(9*var(--u)));animation:none}
.dms-prog--zero .dms-prog__fill{width:calc(2*var(--u));background:#5cd08a}
.dms-prog--full .dms-prog__fill{background:#ffd35c}
.dms-prog--state-neutral .dms-prog__fill{background:#9aa5bd}
.dms-prog--state-bad .dms-prog__fill{background:#e06555}
.dms-prog--pending .dms-prog__fill{background:#c9b26a}
@keyframes dms-flow{0%{transform:translateX(0)}100%{transform:translateX(calc(8*var(--u)))}}
.dms-plate{pointer-events:auto;cursor:pointer;display:inline-flex;align-items:center;gap:calc(3*var(--u));margin:0;padding:calc(1*var(--u)) calc(5*var(--u));font:inherit;font-size:1em;font-weight:700;line-height:1.25;color:#fff;background:rgba(22,26,46,.94);border:calc(1.5*var(--u)) solid var(--plate,#9aa5bd);border-radius:calc(2*var(--u));box-shadow:0 calc(1.5*var(--u)) 0 rgba(0,0,0,.45);letter-spacing:.02em}
.dms-plate{max-width:100%}
.dms-plate>span:nth-child(2){min-width:0;overflow:hidden;text-overflow:ellipsis}
.dms-plate__model{flex:none;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e1ebff;font-size:.82em;font-weight:700;letter-spacing:.01em}
.dms-plate__sub{max-width:132px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.76em;font-weight:600;line-height:1.3;text-shadow:0 1px 2px #101426}
.dms-plate__dot{flex-shrink:0}
.dms-plate:hover{background:#252c4c}
.dms-plate:focus-visible{outline:calc(2*var(--u)) solid #ffd35c;outline-offset:calc(1*var(--u))}
.dms-plate__dot{width:calc(6*var(--u));height:calc(6*var(--u));display:inline-block;background:#9aa5bd;box-shadow:0 0 0 calc(1*var(--u)) #0a0d1c}
.dms-plate[data-state="working"] .dms-plate__dot{background:#5cd08a}
.dms-plate[data-state="thinking"] .dms-plate__dot{background:#7fb4ff}
.dms-plate[data-state="waiting"] .dms-plate__dot{background:#ffd35c}
.dms-plate[data-state="blocked"] .dms-plate__dot{background:#ff8a3c}
.dms-plate[data-state="failed"] .dms-plate__dot{background:#e06555}
.dms-plate[data-state="resting"] .dms-plate__dot{background:#b48bf2}
.dms-plate[data-state="quota"] .dms-plate__dot{background:#ff6fa5}
.dms-plate[data-state="offline"] .dms-plate__dot{background:#6fd0ff}
.dms-plate[data-state="limited"] .dms-plate__dot{background:#e0a03c}
.dms-plate[data-state="idle"] .dms-plate__dot{background:#8a93ad}
.dms-plate__state{font-size:.8em;font-weight:600;color:#ffe3a3}
.dms-plate__sub{font-size:.74em;font-weight:500;opacity:.78}
.dms-tags{display:flex;gap:calc(2*var(--u));align-items:center}
.dms-tag{pointer-events:auto;cursor:pointer;margin:0;padding:calc(.5*var(--u)) calc(4*var(--u));font:inherit;font-size:.82em;font-weight:700;line-height:1.3;border-radius:calc(2*var(--u));border:calc(1*var(--u)) solid #0a0d1c;color:#ffe3a3;background:rgba(22,26,46,.92)}
.dms-tag--sos{color:#ffd9c2;border-color:#c25a2a;background:rgba(94,30,10,.92)}
.dms-tag--sos:hover{background:rgba(130,44,14,.96)}
.dms-tag--sos:focus-visible,.dms-tag:focus-visible{outline:calc(2*var(--u)) solid #ffd35c;outline-offset:calc(1*var(--u))}
.dms-tag--limit{pointer-events:none;color:#ffe3a3;border-color:#b9842c}
.dms-tag--gag{pointer-events:none;color:#e3e8ff;border-color:#6b7ba8}

/* 交互热点（门 / 投影 / 灯） */
.dms-hot{position:absolute;margin:0;padding:0;border:0;background:transparent;cursor:pointer;border-radius:calc(3*var(--u));display:block;font:inherit;color:inherit;pointer-events:auto}
.dms-hot:hover{background:rgba(255,225,110,.16)}
.dms-hot:focus-visible{outline:calc(2*var(--u)) solid #ffd35c;outline-offset:calc(1*var(--u));background:rgba(255,225,110,.12)}
.dms-hot__tip{position:absolute;left:50%;transform:translate(-50%,-100%);top:calc(-2*var(--u));font-size:.86em;background:rgba(22,26,46,.95);color:#fff;border:calc(1*var(--u)) solid #6b7ba8;border-radius:calc(2*var(--u));padding:calc(1*var(--u)) calc(4*var(--u));white-space:nowrap;opacity:0;pointer-events:none}
.dms-hot:hover .dms-hot__tip,.dms-hot:focus-visible .dms-hot__tip{opacity:1}
.dms-lampbtn{display:flex;align-items:flex-start;justify-content:center}
.dms-lampwrap{position:relative;width:100%;height:100%}
.dms-lamp__count{position:absolute;right:calc(-7*var(--u));top:calc(-6*var(--u));min-width:calc(13*var(--u));height:calc(13*var(--u));padding:0 calc(2*var(--u));display:flex;align-items:center;justify-content:center;background:#e0483c;color:#fff;font-size:.9em;font-weight:800;border:calc(1*var(--u)) solid #3a0f0c;border-radius:calc(3*var(--u));line-height:1}
.dms-lamp__count[data-zero="1"]{display:none}

/* 文件卡 */
.dms-file{position:absolute;transform:translate(-50%,-100%);pointer-events:auto;cursor:pointer;display:inline-flex;align-items:center;gap:calc(3*var(--u));margin:0;padding:calc(1.5*var(--u)) calc(4*var(--u));font:inherit;font-size:.9em;font-weight:600;line-height:1.3;color:#2a2233;background:#fff8e6;border:calc(1.5*var(--u)) solid #2a2233;border-bottom-width:calc(2.5*var(--u));border-radius:calc(2*var(--u));white-space:nowrap;box-shadow:0 calc(1.5*var(--u)) 0 rgba(10,10,25,.38)}
.dms-file:hover{background:#fffdf5}
.dms-file:focus-visible{outline:calc(2*var(--u)) solid #ffd35c;outline-offset:calc(1.5*var(--u))}
.dms-file::before{content:"";width:calc(5*var(--u));height:calc(7*var(--u));background:#9aa5bd;box-shadow:inset 0 0 0 calc(1*var(--u)) #4a5270;flex:none}
.dms-file__state{font-size:.82em;font-weight:600;padding:0 calc(2*var(--u));border-radius:calc(1.5*var(--u));background:#e7dfc8;color:#3a3550}
.dms-file[data-state="submitted"]::before{background:#ffd35c}
.dms-file[data-state="received"]::before{background:#7fb4ff}
.dms-file[data-state="reviewing"]::before{background:#7fb4ff}
.dms-file[data-state="returned"]{background:#ffe3dd;border-color:#9e2f28}
.dms-file[data-state="returned"]::before{background:#d94a3d}
.dms-file[data-state="returned"] .dms-file__state{background:#f3b7ae;color:#5a1512}
.dms-file[data-state="approved"]{background:#e3fbe9;border-color:#1f6b45}
.dms-file[data-state="approved"]::before{background:#3ba36b}
.dms-file[data-state="approved"] .dms-file__state{background:#a8e6c1;color:#134029}
.dms-file[data-state="accepted"]{background:#e3fbe9;border-color:#1f6b45}
.dms-file[data-state="accepted"]::before{background:#3ba36b}
.dms-file[data-state="delivered"]{background:#e6ebff;border-color:#3a4c8f}
.dms-file[data-state="delivered"]::before{background:#5b7fd9}
.dms-file[data-state="delivered"] .dms-file__state{background:#b9c6f2;color:#1d2a5c}
.dms-file[data-state="unknown"]::before{background:#b0a8c0}

/* 飞行文件 / 印章 / 彩纸 */
.dms-token{position:absolute;transform:translate(-50%,-50%);pointer-events:none;display:inline-flex;align-items:center;gap:calc(2*var(--u));padding:calc(1*var(--u)) calc(3.5*var(--u));font-size:.9em;font-weight:700;color:#2a2233;background:#fff8e6;border:calc(1.5*var(--u)) solid #2a2233;border-radius:calc(2*var(--u));box-shadow:0 calc(2*var(--u)) 0 rgba(10,10,25,.35);white-space:nowrap}
.dms-token::before{content:"";width:calc(5*var(--u));height:calc(7*var(--u));background:#9aa5bd;flex:none}
.dms-token--red{background:#ffe3dd;border-color:#9e2f28;color:#5a1512}
.dms-token--red::before{background:#d94a3d}
.dms-token--green{background:#e3fbe9;border-color:#1f6b45;color:#134029}
.dms-token--green::before{background:#3ba36b}
.dms-stamp{position:absolute;transform:translate(-50%,-50%) scale(var(--k,1));pointer-events:none;font-size:1.1em;font-weight:800;letter-spacing:.14em;padding:calc(2*var(--u)) calc(5*var(--u));background:rgba(255,252,244,.94);border-radius:calc(3*var(--u));white-space:nowrap}
.dms-stamp--return{color:#b3271f;border:calc(2.5*var(--u)) solid #b3271f;box-shadow:inset 0 0 0 calc(1*var(--u)) rgba(179,39,31,.35)}
.dms-stamp--pass{color:#1a7a4c;border:calc(2.5*var(--u)) solid #1a7a4c;box-shadow:inset 0 0 0 calc(1*var(--u)) rgba(26,122,76,.35)}
.dms-confetti{position:absolute;pointer-events:none;width:calc(4*var(--u));height:calc(2.5*var(--u))}

/* 瞬时叠加：汗、烟、点、Zzz、电火花、断网 */
.dms-fxitem{position:absolute;pointer-events:none;font-size:1em}
.dms-sweat span{position:absolute;width:calc(2.5*var(--u));height:calc(3.5*var(--u));background:#8fdcff;border-radius:50% 50% 50% 50%/60% 60% 40% 40%;animation:dms-sweat .9s steps(4) infinite}
.dms-sweat span:nth-child(2){left:calc(-5*var(--u));animation-delay:.3s}
.dms-sweat span:nth-child(3){left:calc(5*var(--u));animation-delay:.6s}
@keyframes dms-sweat{0%{transform:translateY(0);opacity:1}100%{transform:translateY(calc(7*var(--u)));opacity:0}}
.dms-smoke span{position:absolute;width:calc(5*var(--u));height:calc(4*var(--u));background:rgba(220,224,236,.72);box-shadow:calc(3*var(--u)) 0 0 rgba(220,224,236,.5);animation:dms-smoke 1.2s steps(5) infinite}
.dms-smoke span:nth-child(2){left:calc(8*var(--u));animation-delay:.5s}
@keyframes dms-smoke{0%{transform:translate(0,0);opacity:.85}100%{transform:translate(calc(3*var(--u)),calc(-14*var(--u)));opacity:0}}
.dms-dots span{position:absolute;width:calc(3*var(--u));height:calc(3*var(--u));background:#fff8e6;border:calc(1*var(--u)) solid #2a2233;animation:dms-dots 1.2s steps(1) infinite}
.dms-dots span:nth-child(2){left:calc(6*var(--u));animation-delay:.3s}
.dms-dots span:nth-child(3){left:calc(12*var(--u));animation-delay:.6s}
@keyframes dms-dots{0%{opacity:.25}50%{opacity:1}100%{opacity:.25}}
.dms-zzz span{position:absolute;width:calc(3*var(--u));height:calc(3*var(--u));background:#dfe6ff;border:calc(1*var(--u)) solid #2a2233;animation:dms-zzz 1.6s steps(4) infinite}
.dms-zzz span:nth-child(2){left:calc(5*var(--u));top:calc(-5*var(--u));animation-delay:.5s}
.dms-zzz span:nth-child(3){left:calc(10*var(--u));top:calc(-10*var(--u));animation-delay:1s}
@keyframes dms-zzz{0%{opacity:0;transform:translateY(calc(3*var(--u)))}40%{opacity:1;transform:translateY(0)}100%{opacity:0;transform:translateY(calc(-5*var(--u)))}}
.dms-sparks span{position:absolute;width:calc(3*var(--u));height:calc(3*var(--u));background:#ffe27a;box-shadow:0 0 0 calc(1*var(--u)) #b9892c;animation:dms-spark .3s steps(2) infinite}
.dms-sparks span:nth-child(2){animation-delay:.08s}
.dms-sparks span:nth-child(3){animation-delay:.16s}
.dms-sparks span:nth-child(4){animation-delay:.24s}
@keyframes dms-spark{0%{opacity:1;transform:scale(1)}100%{opacity:.35;transform:scale(.7)}}
.dms-foam span{position:absolute;width:calc(3*var(--u));height:calc(3*var(--u));background:#fff;border-radius:50%;animation:dms-foam 1.1s steps(4) infinite}
.dms-foam span:nth-child(2){animation-delay:.35s}
.dms-foam span:nth-child(3){animation-delay:.7s}
@keyframes dms-foam{0%{transform:translateY(0);opacity:1}100%{transform:translateY(calc(-9*var(--u)));opacity:0}}

/* 显示器 */
.dms-mon{position:absolute;pointer-events:none;display:block}
.dms-mon__bezel{position:absolute;inset:0;background:#1b2136;box-shadow:inset 0 0 0 1px #0c1022}
.dms-mon__screen{position:absolute;left:9%;top:8%;width:82%;height:64%;background:#0d1122;overflow:hidden}
.dms-mon__stand{position:absolute;left:42%;top:72%;width:16%;height:16%;background:#1b2136}
.dms-mon__base{position:absolute;left:26%;top:88%;width:48%;height:8%;background:#1b2136}
.dms-mon__screen::after{content:"";position:absolute;inset:10% 12%;background:none}
.dms-mon[data-app="code"] .dms-mon__screen{background:#14203f}
.dms-mon[data-app="code"] .dms-mon__screen::after{right:34%;background:repeating-linear-gradient(180deg,rgba(127,227,255,.9) 0 1px,transparent 1px 3px)}
.dms-mon[data-anim="1"] .dms-mon__screen::after{animation:dms-scroll .45s steps(3) infinite}
@keyframes dms-scroll{0%{background-position-y:0}100%{background-position-y:3px}}
.dms-mon[data-app="doc"] .dms-mon__screen{background:#f2eddc}
.dms-mon[data-app="doc"] .dms-mon__screen::after{inset:14% 16%;background:repeating-linear-gradient(180deg,rgba(42,34,51,.72) 0 1px,transparent 1px 4px)}
.dms-mon[data-app="art"] .dms-mon__screen{background:#231c3c}
.dms-mon[data-app="art"] .dms-mon__screen::after{inset:14%;background:linear-gradient(90deg,#ff8a5c 0 24%,transparent 24% 30%,#5cd08a 30% 54%,transparent 54% 60%,#7fb4ff 60% 84%,transparent 84%)}
.dms-mon[data-app="calc"] .dms-mon__screen{background:#12302b}
.dms-mon[data-app="calc"] .dms-mon__screen::after{inset:14%;background:repeating-linear-gradient(90deg,rgba(92,208,138,.85) 0 3px,transparent 3px 7px)}
.dms-mon[data-app="limit"] .dms-mon__screen{background:#3a2f1a}
.dms-mon[data-app="limit"] .dms-mon__screen::after{inset:22% 22%;background:repeating-linear-gradient(90deg,rgba(255,211,92,.9) 0 3px,transparent 3px 6px)}
.dms-mon[data-app="blue"] .dms-mon__screen{background:#2a63d9}
.dms-mon[data-app="blue"] .dms-mon__screen::after{inset:20% 16%;background:repeating-linear-gradient(180deg,rgba(255,255,255,.92) 0 2px,transparent 2px 5px)}
.dms-mon[data-app="dark"] .dms-mon__screen{background:#121420}
.dms-mon[data-app="idle"] .dms-mon__screen{background:#0d1122}
.dms-mon[data-app="off"] .dms-mon__screen{background:#05070d}
.dms-root[data-period="night"] .dms-mon[data-app="code"] .dms-mon__screen,
.dms-root[data-period="night"] .dms-mon[data-app="doc"] .dms-mon__screen,
.dms-root[data-period="night"] .dms-mon[data-app="calc"] .dms-mon__screen{box-shadow:0 0 calc(12*var(--u)) rgba(127,227,255,.38)}

/* 查岗手机热区 */
.dms-phonehit{position:absolute;margin:0;padding:0;border:calc(1*var(--u)) dashed transparent;background:transparent;cursor:pointer;border-radius:calc(2*var(--u));pointer-events:auto}
.dms-phonehit:hover{border-color:rgba(255,211,92,.7);background:rgba(255,211,92,.1)}
.dms-phonehit:focus-visible{outline:calc(2*var(--u)) solid #ffd35c;outline-offset:calc(1*var(--u))}

/* 阻塞原因弹层 */
.dms-pop{position:absolute;z-index:9;pointer-events:auto;background:#1b2138;color:#fff;border:calc(2*var(--u)) solid #d07a34;border-radius:calc(3*var(--u));padding:calc(5*var(--u)) calc(7*var(--u)) calc(4*var(--u));font-size:.96em;line-height:1.45;box-shadow:0 calc(3*var(--u)) 0 rgba(0,0,0,.45);min-width:calc(150*var(--u));max-width:calc(230*var(--u))}
.dms-pop__title{font-weight:800;color:#ffd9b8;margin-bottom:calc(2*var(--u));display:flex;justify-content:space-between;gap:calc(8*var(--u));align-items:center}
.dms-pop__close{pointer-events:auto;cursor:pointer;margin:0;padding:0 calc(4*var(--u));font:inherit;font-size:.9em;font-weight:800;line-height:1.5;color:#fff;background:#3a4468;border:calc(1*var(--u)) solid #0a0d1c;border-radius:calc(2*var(--u))}
.dms-pop__close:focus-visible{outline:calc(2*var(--u)) solid #ffd35c}
.dms-pop__row{display:flex;gap:calc(4*var(--u))}
.dms-pop__k{color:#a9b6d8;flex:none}
.dms-pop__v{color:#fff;word-break:break-word}

/* 低动效：关闭全部动画与过渡 */
.dms-root[data-motion="reduced"] .dms-prog--flow .dms-prog__fill{animation:none;width:100%;background:repeating-linear-gradient(90deg,#5cd08a 0 calc(4*var(--u)),rgba(92,208,138,.28) calc(4*var(--u)) calc(8*var(--u)))}
.dms-root[data-motion="reduced"] .dms-bubble{animation:none}
.dms-root[data-motion="reduced"] .dms-mon[data-anim="1"] .dms-mon__screen::after{animation:none}
.dms-root[data-motion="reduced"] .dms-sweat span,
.dms-root[data-motion="reduced"] .dms-smoke span,
.dms-root[data-motion="reduced"] .dms-dots span,
.dms-root[data-motion="reduced"] .dms-zzz span,
.dms-root[data-motion="reduced"] .dms-sparks span,
.dms-root[data-motion="reduced"] .dms-foam span{animation:none;opacity:1;transform:none}
.dms-root[data-motion="reduced"] .dms-sweat span{position:static;display:inline-block;margin-right:calc(1*var(--u))}
.dms-root[data-motion="reduced"] .dms-smoke span,.dms-root[data-motion="reduced"] .dms-zzz span,.dms-root[data-motion="reduced"] .dms-foam span{position:static;display:inline-block;margin-right:calc(1*var(--u))}
.dms-root[data-motion="reduced"] .dms-dots span,.dms-root[data-motion="reduced"] .dms-sparks span{position:static;display:inline-block;margin-right:calc(1*var(--u))}
@media (prefers-reduced-motion: reduce){
  .dms-bubble--pop{animation:none}
}
`.trim()

let injected = false
export function ensureStyle() {
  if (injected) return
  injected = true
  if (typeof document === 'undefined') return
  if (document.querySelector('style[data-dms-style="dumate-scene"]')) return
  const el = document.createElement('style')
  el.setAttribute('data-dms-style', 'dumate-scene')
  el.textContent = SCENE_CSS
  document.head.appendChild(el)
}
