<template>
  <el-dialog
    v-model="show"
    :title="I18nT('mysql.addDatabase')"
    width="600px"
    :destroy-on-close="true"
    class="host-edit new-project"
    @closed="closedFn"
  >
    <template #default>
      <div class="main-wapper">
        <el-form ref="formRef" label-position="top" :model="form" :rules="rules" @submit.prevent>
          <el-form-item :label="I18nT('mysql.databaseName')" prop="database">
            <el-input
              v-model="form.database"
              :placeholder="I18nT('mysql.inputDatabaseName')"
              clearable
            ></el-input>
          </el-form-item>

          <el-form-item :label="I18nT('mysql.charset')" prop="charset">
            <el-select
              v-model="form.charset"
              :placeholder="I18nT('mysql.inputCharset')"
              style="width: 100%"
            >
              <el-option
                v-for="charset in charsetOptions"
                :key="charset"
                :label="charset"
                :value="charset"
              ></el-option>
            </el-select>
          </el-form-item>

          <el-form-item :label="I18nT('mysql.collation')" prop="collation">
            <el-select
              v-model="form.collation"
              :empty-values="[null, undefined]"
              :placeholder="I18nT('mysql.inputCollation')"
              style="width: 100%"
            >
              <el-option
                v-for="option in collationOptions"
                :key="option.value || 'default'"
                :label="option.label"
                :value="option.value"
              ></el-option>
            </el-select>
          </el-form-item>

          <el-form-item :label="I18nT('common.label.username')" prop="user">
            <el-input
              v-model="form.user"
              :placeholder="I18nT('mysql.inputUser')"
              clearable
            ></el-input>
          </el-form-item>

          <el-form-item :label="I18nT('common.label.password')" prop="password">
            <el-input v-model="form.password" :placeholder="I18nT('mysql.inputPassword')"
              ><template #append>
                <el-button :icon="Refresh" @click.stop="passwordChange()"></el-button> </template
            ></el-input>
          </el-form-item>
        </el-form>
      </div>
    </template>
    <template #footer>
      <div class="dialog-footer">
        <el-button :disabled="running" @click="show = false">{{ I18nT('base.cancel') }}</el-button>
        <el-button :loading="running" :disabled="running" type="primary" @click="doSave">{{
          I18nT('base.confirm')
        }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>
<script lang="ts" setup>
  import { computed, ref, watch } from 'vue'
  import { AsyncComponentSetup } from '@/util/AsyncComponent'
  import { I18nT } from '@lang/index'
  import { uuid } from '@/util/Index'
  import { compareVersions } from '@shared/compare-versions'
  import { MySQLManage } from '@/components/Mysql/Manage/manage'
  import type { ModuleInstalledItem } from '@/core/Module/ModuleInstalledItem'
  import { Refresh } from '@element-plus/icons-vue'

  const props = defineProps<{
    item: ModuleInstalledItem
  }>()

  const { show, onClosed, onSubmit, closedFn } = AsyncComponentSetup()

  const running = ref(false)
  const formRef = ref()

  const charsetOptions = ['utf8', 'utf8mb4', 'gbk', 'big5']

  const form = ref({
    database: '',
    charset: 'utf8mb4',
    collation: '',
    user: '',
    password: uuid(16)
  })

  const collationOptions = computed(() => {
    const defaultOption = { label: I18nT('mysql.collationDefault'), value: '' }
    const charset = form.value.charset
    let collations: string[] = []

    if (charset === 'utf8mb4') {
      collations = ['utf8mb4_unicode_ci', 'utf8mb4_general_ci', 'utf8mb4_bin']
      const version = props.item.version
      if (version) {
        try {
          if (props.item.typeFlag === 'mysql' && compareVersions(version, '8.0.0') >= 0) {
            collations.unshift('utf8mb4_0900_ai_ci')
          } else if (
            props.item.typeFlag === 'mariadb' &&
            compareVersions(version, '10.10.1') >= 0
          ) {
            collations.unshift('utf8mb4_uca1400_ai_ci')
          }
        } catch {
          // Ignore malformed version strings and keep baseline utf8mb4 collations.
        }
      }
    } else if (charset === 'utf8') {
      collations = ['utf8_unicode_ci', 'utf8_general_ci', 'utf8_bin']
    } else if (charset === 'gbk') {
      collations = ['gbk_chinese_ci', 'gbk_bin']
    } else if (charset === 'big5') {
      collations = ['big5_chinese_ci', 'big5_bin']
    }

    return [defaultOption, ...collations.map((c) => ({ label: c, value: c }))]
  })

  watch(
    () => form.value.charset,
    () => {
      form.value.collation = ''
    }
  )

  watch(
    () => form.value.database,
    (val) => {
      form.value.user = val
    }
  )

  // 验证规则
  const rules = {
    database: [
      { required: true, message: I18nT('mysql.inputDatabaseName'), trigger: 'blur' },
      {
        pattern: /^[a-zA-Z][a-zA-Z0-9_]{2,63}$/,
        message: I18nT('mysql.databaseNameFormatError'),
        trigger: 'blur'
      }
    ],
    charset: [{ required: true, message: I18nT('mysql.inputCharset'), trigger: 'change' }],
    user: [
      { required: true, message: I18nT('mysql.inputUser'), trigger: 'blur' },
      {
        pattern: /^[a-zA-Z][a-zA-Z0-9_]{2,31}$/,
        message: I18nT('mysql.userFormatError'),
        trigger: 'blur'
      }
    ],
    password: [
      { required: true, message: I18nT('mysql.inputPassword'), trigger: 'blur' },
      { min: 3, message: I18nT('mysql.passwordSizeError'), trigger: 'blur' },
      {
        validator: (rule: any, value: string, callback: any) => {
          const regex = /['"，。？！；：“”‘’（）【】《》￥&\u4e00-\u9fa5]+/g
          if (regex.test(value)) {
            callback(new Error(I18nT('mysql.passwordFormatError')))
          } else {
            callback()
          }
        },
        trigger: 'blur'
      }
    ]
  }

  const passwordChange = () => {
    form.value.password = uuid(16)
  }

  const doSave = async () => {
    if (running.value) {
      return
    }
    try {
      // 验证表单
      await formRef.value.validate()
      running.value = true
      MySQLManage.addDatabase(props.item, form.value)
        .then(() => {
          show.value = false
        })
        .catch(() => {
          running.value = false
        })
    } catch {
      running.value = false
    }
  }

  defineExpose({
    show,
    onSubmit,
    onClosed
  })
</script>
