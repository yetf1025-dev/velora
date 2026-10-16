
# Agents.md

## 项目技术栈
- **框架**: Vue 3 (Composition API)
- **语言**: TypeScript
- **UI**: Element Plus (ElementUI Vue3 版本)
- **状态管理**: Pinia
- **路由**: Vue Router 4
- **HTTP 请求**: Axios
- **构建工具**: Vite
- **代码规范**:
  - ESLint + Prettier
  - TypeScript 严格模式开启
  - 组件及文件名使用 `PascalCase`
  - 事件名使用 `kebab-case`
  - Props 和 Emits 必须有类型定义
  - 禁止使用 `any`

## 目录结构建议

```text
src/
├─ api/                 # 接口请求封装
├─ assets/              # 静态资源，如图片、字体、样式
├─ components/          # 公共组件
│  ├─ BaseButton.vue
│  └─ BaseModal.vue
├─ composables/         # 可复用逻辑（Composition API Hooks）
├─ directives/          # 自定义指令
├─ enums/               # 枚举定义
├─ router/              # 路由配置
├─ store/               # Pinia 状态管理
├─ styles/              # 全局样式
├─ utils/               # 工具函数
├─ views/               # 页面级组件
│  ├─ Home.vue
│  └─ Login.vue
└─ App.vue
```

## 组件开发规范

1. **命名规范**
   - 组件名使用 `PascalCase`，如 `UserCard.vue`。
   - 组件事件使用 `kebab-case`，如 `@update-user="onUpdateUser"`。
2. **Props**
   - 必须定义类型和默认值。
   - 禁止使用 `any`。
   ```ts
   defineProps<{
     name: string
     age?: number
   }>()
   ```
3. **Emits**
   - 显式声明 emits 类型。
   ```ts
   const emit = defineEmits<{
     (e: 'update', value: string): void
   }>()
   ```
4. **样式**
   - 使用 `scoped` 或 `module`，避免全局污染。
   - 建议使用 BEM 命名法。

## HTTP 请求规范

- 所有接口统一使用 `api` 目录封装。
- Axios 实例统一配置 baseURL、timeout、拦截器。
- 异常统一处理：
  - 200 以外状态抛出异常
  - 请求失败可通过全局提示组件（ElementUI Message）展示
```ts
import axios from 'axios'

const service = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  timeout: 5000
})

service.interceptors.response.use(
  response => response.data,
  error => {
    ElMessage.error(error.message)
    return Promise.reject(error)
  }
)
```

## 路由规范

- 路由配置单独维护 `router/index.ts`。
- 动态路由使用懒加载。
- 命名路由，避免硬编码路径。

```ts
import { createRouter, createWebHistory } from 'vue-router'

const routes = [
  {
    path: '/',
    name: 'Home',
    component: () => import('@/views/Home.vue')
  }
]

export const router = createRouter({
  history: createWebHistory(),
  routes
})
```

## 状态管理规范（Pinia）

- 每个模块一个 store 文件，文件名小写 + `.ts`。
- 使用 Composition API 风格定义 store。
```ts
import { defineStore } from 'pinia'

export const useUserStore = defineStore('user', {
  state: () => ({
    name: '',
    token: ''
  }),
  actions: {
    setToken(token: string) {
      this.token = token
    }
  }
})
```

## 代码风格与规范

- 使用 ESLint + Prettier 自动格式化。
- 禁止在提交中出现 console.log，调试信息。
- 所有函数必须有返回类型。
- 避免直接操作 DOM，优先 Vue 响应式。

## 提交规范

- 使用 Git Commitizen 约束提交信息。
- 格式：
  ```
  <type>(<scope>): <subject>
  ```
  - type: feat、fix、docs、style、refactor、test、chore
  - scope: 可选，表示影响的模块
  - subject: 简短描述
- 例如：
  ```
  feat(login): add remember me option
  ```
