import { fileURLToPath, URL } from 'node:url'
import fs from 'node:fs'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import { createSvgIconsPlugin } from 'vite-plugin-svg-icons'
import { resolve } from 'node:path'
import devServerConfig from './config/dev-server.json'

export default defineConfig(({ command }) => {
  const backendBaseUrl = devServerConfig.backendBaseUrl

  const httpsOptions = command === 'serve' && devServerConfig.httpsEnabled
    ? {
        key: fs.readFileSync(devServerConfig.sslKeyPath),
        cert: fs.readFileSync(devServerConfig.sslCertPath),
      }
    : undefined

  const backendProxy = {
    target: backendBaseUrl,
    changeOrigin: true,
    configure(proxy) {
      proxy.on('error', (error, request) => {
        console.error('[vite proxy] backend unavailable', {
          target: backendBaseUrl,
          method: request?.method,
          url: request?.url,
          code: error?.code,
          message: error?.message,
        })
      })
    },
  }
  const certificateProxy = {
    ...backendProxy,
    proxyTimeout: 35 * 60 * 1000,
    timeout: 35 * 60 * 1000,
  }

  return {
    plugins: [
      vue(),
      vueDevTools(),
      createSvgIconsPlugin({
        iconDirs: [resolve(process.cwd(), 'src/assets/svg')],
        symbolId: 'icon-[dir]-[name]',
      }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      host: devServerConfig.host,
      port: Number(devServerConfig.port),
      open: false,
      cors: true,
      https: httpsOptions,
      proxy: {
        '/asset/certificate': certificateProxy,
        '/api': backendProxy,
        '/asset': backendProxy,
        '/userInfo': backendProxy,
        '/admin': backendProxy,
        '/audit': backendProxy,
      },
    },
  }
})
