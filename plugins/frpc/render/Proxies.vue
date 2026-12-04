<template>
  <div class="host-list">
    <div class="frpc-toolbar flex items-center gap-2.5">
      <el-button-group>
        <el-button
          style="padding-left: 30px; padding-right: 30px"
          :disabled="!frpcController.profile || frpcController.working"
          @click="openAdd"
        >
          添加代理
        </el-button>
      </el-button-group>
      <el-tooltip
        content="保存后写入当前启动配置 的 [[proxies]]，服务运行中会自动重启"
        :show-after="600"
      >
        <el-icon class="opacity-60"><InfoFilled /></el-icon>
      </el-tooltip>
    </div>

    <el-card :header="null">
      <el-table
        v-loading="frpcController.loadingProxies"
        :data="frpcController.proxies"
        row-key="name"
      >
        <el-table-column prop="name" label="名称" min-width="120" />
        <el-table-column label="类型" width="120">
          <template #default="{ row }">{{ labelFor(row.type) }}</template>
        </el-table-column>
        <el-table-column label="本地地址" min-width="150">
          <template #default="{ row }">{{ row.localIP }}:{{ row.localPort }}</template>
        </el-table-column>
        <el-table-column label="远程端口" width="90">
          <template #default="{ row }">
            {{ proxyNeedsRemotePort(row.type) ? row.remotePort : '-' }}
          </template>
        </el-table-column>
        <el-table-column label="域名" min-width="200">
          <template #default="{ row }">
            <span v-if="row.customDomains?.length">{{ row.customDomains.join(', ') }}</span>
            <span v-else class="opacity-40">-</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="120" align="right">
          <template #default="{ row }">
            <el-button
              link
              :disabled="!row.editable || frpcController.working"
              @click="openEdit(row)"
              >编辑</el-button
            >
            <el-button link type="danger" :disabled="frpcController.working" @click="remove(row)"
              >删除</el-button
            >
          </template>
        </el-table-column>
        <template #empty>暂无代理，点「添加代理」创建</template>
      </el-table>
    </el-card>

    <el-drawer
      v-model="visible"
      size="500px"
      :close-on-click-modal="false"
      :destroy-on-close="true"
      class="host-edit-drawer"
      :with-header="false"
    >
      <div class="host-edit">
        <div class="nav pl-3 pr-5">
          <div class="left" @click="visible = false">
            <yb-icon :svg="import('@/svg/delete.svg?raw')" class="top-back-icon" />
            <span class="ml-3">{{ editing ? '编辑代理' : '添加代理' }}</span>
          </div>
          <el-button :loading="frpcController.working" class="shrink0" @click="save"
            >保存</el-button
          >
        </div>
        <el-scrollbar class="flex-1">
          <div class="main-wapper p-3">
            <div class="main p-5">
              <input
                v-model.trim="form.name"
                class="input w-full"
                placeholder="代理名称，例如 web"
              />
              <div class="mt-3">
                <el-select v-model="form.type" style="width: 100%">
                  <el-option
                    v-for="item in proxyTypes"
                    :key="item"
                    :label="proxyTypeLabel[item]"
                    :value="item"
                  />
                </el-select>
              </div>
              <input
                v-model.trim="form.localIP"
                class="input w-full mt-3"
                placeholder="本地 IP，默认 127.0.0.1"
              />
              <div class="flex items-center gap-3 mt-3">
                <input
                  v-model.number="form.localPort"
                  type="number"
                  class="input flex-1 min-w-0"
                  placeholder="本地端口"
                />
                <input
                  v-if="proxyNeedsRemotePort(form.type)"
                  v-model.number="form.remotePort"
                  type="number"
                  class="input flex-1 min-w-0"
                  placeholder="远程端口"
                />
              </div>
              <div v-if="portHint" class="text-xs opacity-60 mt-2">{{ portHint }}</div>

              <textarea
                v-if="proxyNeedsDomain(form.type)"
                v-model.trim="form.domainsText"
                class="input-textarea w-full mt-3"
                placeholder="自定义域名，每行一个，例如 web.example.com"
              ></textarea>

              <template v-if="form.type === 'https'">
                <div class="path-choose mt-3">
                  <input
                    v-model.trim="form.crtPath"
                    class="input"
                    placeholder="证书 crt 路径（留空由 frps 管理证书）"
                  />
                  <div class="icon-block" @click="chooseCert('crt')">
                    <yb-icon
                      :svg="import('@/svg/folder.svg?raw')"
                      class="choose"
                      width="18"
                      height="18"
                    />
                  </div>
                </div>
                <div class="path-choose mt-3">
                  <input v-model.trim="form.keyPath" class="input" placeholder="证书 key 路径" />
                  <div class="icon-block" @click="chooseCert('key')">
                    <yb-icon
                      :svg="import('@/svg/folder.svg?raw')"
                      class="choose"
                      width="18"
                      height="18"
                    />
                  </div>
                </div>
              </template>
            </div>
          </div>
        </el-scrollbar>
      </div>
    </el-drawer>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onMounted, reactive, ref } from 'vue'
  import { ElMessageBox } from 'element-plus'
  import { InfoFilled } from '@element-plus/icons-vue'
  import { proxyNeedsDomain, proxyNeedsRemotePort, proxyTypeLabel, proxyTypes } from '../config'
  import type { ProxyRow, ProxyType } from '../config'

  import { frpcController } from './controller'

  const editProfile = ref('')
  const visible = ref(false)
  /** 非空表示编辑，值为修改前的名称 */
  const editing = ref('')

  type FormState = {
    name: string
    type: ProxyType
    localIP: string
    localPort: number
    remotePort: number
    domainsText: string
    crtPath: string
    keyPath: string
  }

  const blank = (): FormState => ({
    name: '',
    type: 'tcp',
    localIP: '127.0.0.1',
    localPort: 8080,
    remotePort: 6080,
    domainsText: '',
    crtPath: '',
    keyPath: ''
  })
  const form = reactive<FormState>(blank())

  function labelFor(type: ProxyType) {
    return proxyTypeLabel[type] ?? type
  }

  /** http/https/tcpmux 不占独立端口，靠 frps 的全局端口按域名分流 */
  const portHint = computed(() => {
    if (form.type === 'http') {
      return '对外通过 frps 的 vhostHTTPPort 按域名访问，不需要单独分配远程端口'
    }
    if (form.type === 'https') {
      return '对外通过 frps 的 vhostHTTPSPort 按域名访问，证书由 frps 或下方 https2http 处理'
    }
    if (form.type === 'tcpmux') {
      return '对外通过 frps 的 tcpmuxHTTPConnectPort 按域名区分，不需要远程端口'
    }
    return ''
  })

  function openAdd() {
    editProfile.value = frpcController.profile
    editing.value = ''
    Object.assign(form, blank())
    visible.value = true
  }

  function openEdit(row: ProxyRow) {
    editProfile.value = frpcController.profile
    editing.value = row.name
    Object.assign(form, {
      name: row.name,
      type: row.type,
      localIP: row.localIP,
      localPort: row.localPort,
      remotePort: row.remotePort || 6080,
      domainsText: (row.customDomains ?? []).join('\n'),
      crtPath: row.crtPath ?? '',
      keyPath: row.keyPath ?? ''
    })
    visible.value = true
  }

  /** 按类型丢弃不相关字段，避免 frp 报 unknown field */
  function buildPayload(): Partial<ProxyRow> {
    const needsDomain = proxyNeedsDomain(form.type)
    const isHttps = form.type === 'https'
    return {
      name: form.name,
      type: form.type,
      localIP: form.localIP,
      localPort: form.localPort,
      remotePort: proxyNeedsRemotePort(form.type) ? form.remotePort : 0,
      customDomains: needsDomain
        ? form.domainsText
            .split(/\r?\n/)
            .map((item) => item.trim())
            .filter(Boolean)
        : [],
      crtPath: isHttps ? form.crtPath : '',
      keyPath: isHttps ? form.keyPath : '',
      multiplexer: form.type === 'tcpmux' ? 'httpconnect' : ''
    }
  }

  async function chooseCert(flag: 'crt' | 'key') {
    const field = flag === 'crt' ? 'crtPath' : 'keyPath'
    const profile = editProfile.value
    const name = editing.value
    const chosen = await frpcController.pickCertificate(flag, form[field])
    if (chosen && visible.value && editProfile.value === profile && editing.value === name) {
      form[field] = chosen
    }
  }

  async function save() {
    if (await frpcController.saveProxy(editProfile.value, editing.value, buildPayload())) {
      visible.value = false
    }
  }

  async function remove(row: ProxyRow) {
    const profile = frpcController.profile
    try {
      await ElMessageBox.confirm('确定删除代理「' + row.name + '」？', '提示', { type: 'warning' })
    } catch {
      return
    }
    await frpcController.removeProxy(profile, row.name)
  }

  onMounted(() => frpcController.loadProxies())
</script>
