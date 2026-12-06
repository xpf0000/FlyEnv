<template>
  <div class="host-list">
    <div class="frpc-toolbar flex items-center gap-2.5">
      <el-button-group>
        <el-button
          style="padding-left: 30px; padding-right: 30px"
          :disabled="!frpcController.profile || frpcController.working"
          @click="openAdd"
        >
          {{ t('addProxy') }}
        </el-button>
      </el-button-group>
      <el-tooltip :content="t('proxyHelp')" :show-after="600">
        <el-icon class="opacity-60"><InfoFilled /></el-icon>
      </el-tooltip>
    </div>

    <el-card :header="null">
      <el-table
        v-loading="frpcController.loadingProxies"
        :data="frpcController.proxies"
        row-key="name"
      >
        <el-table-column prop="name" :label="t('name')" min-width="120" />
        <el-table-column :label="t('type')" width="120">
          <template #default="{ row }">{{ labelFor(row.type) }}</template>
        </el-table-column>
        <el-table-column :label="t('localAddress')" min-width="150">
          <template #default="{ row }">{{ row.localIP }}:{{ row.localPort }}</template>
        </el-table-column>
        <el-table-column :label="t('remotePort')" min-width="112">
          <template #default="{ row }">
            {{ proxyNeedsRemotePort(row.type) ? row.remotePort : '-' }}
          </template>
        </el-table-column>
        <el-table-column :label="t('domains')" min-width="200">
          <template #default="{ row }">
            <span v-if="row.customDomains?.length">{{ row.customDomains.join(', ') }}</span>
            <span v-else class="opacity-40">-</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('actions')" width="120" align="right">
          <template #default="{ row }">
            <el-button
              link
              :disabled="!row.editable || frpcController.working"
              @click="openEdit(row)"
              >{{ t('edit') }}</el-button
            >
            <el-button link type="danger" :disabled="frpcController.working" @click="remove(row)">{{
              t('delete')
            }}</el-button>
          </template>
        </el-table-column>
        <template #empty>{{ t('noProxies') }}</template>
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
            <span class="ml-3">{{ editing ? t('editProxy') : t('addProxy') }}</span>
          </div>
          <el-button :loading="frpcController.working" class="shrink0" @click="save">{{
            t('save')
          }}</el-button>
        </div>
        <el-scrollbar class="flex-1">
          <div class="main-wapper p-3">
            <div class="main p-5">
              <input v-model.trim="form.name" class="input w-full" :placeholder="t('proxyName')" />
              <div class="mt-3">
                <el-select v-model="form.type" style="width: 100%">
                  <el-option
                    v-for="item in proxyTypes"
                    :key="item"
                    :label="labelFor(item)"
                    :value="item"
                  />
                </el-select>
              </div>
              <input
                v-model.trim="form.localIP"
                class="input w-full mt-3"
                :placeholder="t('localIp')"
              />
              <div class="flex items-center gap-3 mt-3">
                <input
                  v-model.number="form.localPort"
                  type="number"
                  class="input flex-1 min-w-0"
                  :placeholder="t('localPort')"
                />
                <input
                  v-if="proxyNeedsRemotePort(form.type)"
                  v-model.number="form.remotePort"
                  type="number"
                  class="input flex-1 min-w-0"
                  :placeholder="t('remotePort')"
                />
              </div>
              <div v-if="portHint" class="text-xs opacity-60 mt-2">{{ portHint }}</div>

              <textarea
                v-if="proxyNeedsDomain(form.type)"
                v-model.trim="form.domainsText"
                class="input-textarea w-full mt-3"
                :placeholder="t('domainNames')"
              ></textarea>

              <template v-if="form.type === 'https'">
                <div class="path-choose mt-3">
                  <input v-model.trim="form.crtPath" class="input" :placeholder="t('certPath')" />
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
                  <input v-model.trim="form.keyPath" class="input" :placeholder="t('keyPath')" />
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
  import { t } from '../../frp-shared/lang/render'
  import { computed, onMounted, reactive, ref } from 'vue'
  import { ElMessageBox } from 'element-plus'
  import { InfoFilled } from '@element-plus/icons-vue'
  import { proxyNeedsDomain, proxyNeedsRemotePort, proxyTypes } from '../config'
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
    return type === 'tcpmux' ? t('tcpMux') : type
  }

  /** http/https/tcpmux 不占独立端口，靠 frps 的全局端口按域名分流 */
  const portHint = computed(() => {
    if (form.type === 'http') {
      return t('httpHint')
    }
    if (form.type === 'https') {
      return t('httpsHint')
    }
    if (form.type === 'tcpmux') {
      return t('tcpMuxHint')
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
      await ElMessageBox.confirm(t('deleteProxy', { name: row.name }), t('confirmTitle'), {
        type: 'warning'
      })
    } catch {
      return
    }
    await frpcController.removeProxy(profile, row.name)
  }

  onMounted(() => frpcController.loadProxies())
</script>
