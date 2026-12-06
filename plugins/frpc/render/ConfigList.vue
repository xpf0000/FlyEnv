<template>
  <div class="host-list">
    <div class="frpc-toolbar flex items-center gap-2.5">
      <el-button-group>
        <el-button
          style="padding-left: 30px; padding-right: 30px"
          :disabled="frpcController.working"
          @click="openCreate"
        >
          {{ t('newProfile') }}
        </el-button>
      </el-button-group>
      <el-tooltip :content="t('profileHelp')" :show-after="600">
        <el-icon class="opacity-60"><InfoFilled /></el-icon>
      </el-tooltip>
    </div>

    <el-card :header="null">
      <el-table
        v-loading="frpcController.loadingConfigs"
        :data="frpcController.configs"
        row-key="name"
      >
        <el-table-column :label="t('configFile')" min-width="240">
          <template #default="{ row }">
            <span>{{ row.name }}</span>
            <el-tag v-if="row.active" size="small" type="success" class="ml-2">{{
              t('startup')
            }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="t('note')" min-width="180">
          <template #default="{ row }">
            <input
              :value="row.note"
              :disabled="frpcController.working"
              class="frpc-note"
              :placeholder="t('addNote')"
              @blur="saveNote(row, $event)"
              @keyup.enter="($event.target as HTMLInputElement).blur()"
            />
          </template>
        </el-table-column>
        <el-table-column :label="t('actions')" width="230" align="right">
          <template #default="{ row }">
            <el-button
              link
              :disabled="row.active || frpcController.working"
              @click="activate(row)"
              >{{ t('useAtStartup') }}</el-button
            >
            <el-button link @click="emit('edit', row.name)">{{ t('edit') }}</el-button>
            <el-button
              link
              type="danger"
              :disabled="frpcController.configs.length <= 1 || frpcController.working"
              @click="remove(row)"
            >
              {{ t('delete') }}
            </el-button>
          </template>
        </el-table-column>
        <template #empty>{{ t('noProfiles') }}</template>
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
            <span class="ml-3">{{ t('newProfile') }}</span>
          </div>
          <el-button :loading="frpcController.working" class="shrink0" @click="create">{{
            t('create')
          }}</el-button>
        </div>
        <el-scrollbar class="flex-1">
          <div class="main-wapper p-3">
            <div class="main p-5">
              <input v-model.trim="newName" class="input w-full" :placeholder="t('profileName')" />
              <input
                v-model.trim="newNote"
                class="input w-full mt-3"
                :placeholder="t('profileNote')"
              />
            </div>
          </div>
        </el-scrollbar>
      </div>
    </el-drawer>
  </div>
</template>

<script lang="ts" setup>
  import { t } from '../../frp-shared/lang/render'
  import { onMounted, ref } from 'vue'
  import { ElMessageBox } from 'element-plus'
  import { InfoFilled } from '@element-plus/icons-vue'
  import type { ConfigRow } from '../fork/profiles'
  import { frpcController } from './controller'

  const emit = defineEmits<{ edit: [name: string] }>()
  const visible = ref(false)
  const newName = ref('')
  const newNote = ref('')

  function openCreate() {
    newName.value = ''
    newNote.value = ''
    visible.value = true
  }

  async function create() {
    if (await frpcController.createConfig(newName.value, newNote.value)) visible.value = false
  }

  function saveNote(row: ConfigRow, event: FocusEvent) {
    const input = event.target as HTMLInputElement
    if (input.value.trim() !== row.note) void frpcController.saveNote(row.name, input.value)
  }

  function activate(row: ConfigRow) {
    void frpcController.activate(row.name)
  }

  async function remove(row: ConfigRow) {
    try {
      await ElMessageBox.confirm(t('deleteProfile', { name: row.name }), t('confirmTitle'), {
        type: 'warning'
      })
    } catch {
      return
    }
    await frpcController.removeConfig(row.name)
  }

  onMounted(() => frpcController.loadConfigs())
</script>

<style>
  /* 抵消宿主 .main-block 的 padding-top；上下留同一间距，避免视觉不平衡 */
  .frpc-toolbar {
    margin-top: -20px;
    margin-bottom: 16px;
  }
  .frpc-note {
    width: 100%;
    background: transparent;
    border: none;
    border-bottom: 1px solid transparent;
    color: inherit;
    font-size: inherit;
    outline: none;
    padding: 2px 0;
  }
  .frpc-note:hover {
    border-bottom-color: rgba(255, 255, 255, 0.22);
  }
  .frpc-note:focus {
    border-bottom-color: #01cc74;
  }
  .frpc-note::placeholder {
    color: rgba(255, 255, 255, 0.32);
  }
</style>
