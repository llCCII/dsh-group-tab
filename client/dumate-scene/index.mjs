// dumate-scene 入口（WG1 约定）：原生 ES 模块，React 由宿主注入，无 JSX、无外网、无运行时依赖。
// 导出：
//   createScene(React)  → 场景组件 { view, onAction, reducedMotion }
//   createAvatar(React) → 头像组件 { member, size }
import { createScene } from './src/scene.mjs'
import { createAvatar } from './src/avatar.mjs'
import { VERSION, periodOf, PERIOD_LABEL } from './src/theme.mjs'

export { createScene, createAvatar }
export const SCENE_VERSION = VERSION
export { periodOf, PERIOD_LABEL }

const dumateScene = { VERSION, createScene, createAvatar }
export default dumateScene