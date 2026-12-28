<template>
  <el-dialog
    v-model="show"
    :title="groupId ? I18nT('host.siteGroups.edit') : I18nT('host.siteGroups.create')"
    width="620px"
    class="dark:bg-[#1d2033]"
    destroy-on-close
  >
    <el-form label-position="top">
      <el-form-item :label="I18nT('common.label.name')" required>
        <el-input
          v-model.trim="name"
          maxlength="64"
          show-word-limit
          :placeholder="I18nT('host.siteGroups.namePlaceholder')"
        />
      </el-form-item>
      <el-form-item :label="I18nT('host.siteGroups.color')">
        <div class="flex flex-wrap items-center gap-2">
          <button
            v-for="item in SITE_GROUP_COLORS"
            :key="item"
            type="button"
            class="site-group-color-swatch"
            :class="{ active: color === item }"
            :style="{ backgroundColor: item }"
            :aria-label="item"
            @click="color = item"
          ></button>
          <el-color-picker v-model="color" />
        </div>
      </el-form-item>
      <el-form-item :label="I18nT('host.siteGroups.sites')">
        <div class="w-full">
          <el-input
            v-model.trim="search"
            clearable
            :placeholder="I18nT('common.action.search')"
            class="mb-3"
          />
          <el-scrollbar max-height="320px" class="site-group-site-list">
            <el-empty
              v-if="visibleSites.length === 0"
              :description="I18nT('host.siteGroups.noSites')"
            />
            <label v-for="site in visibleSites" :key="site.id" class="site-group-site-option">
              <el-checkbox
                :model-value="selectedSiteIds.includes(site.id)"
                @change="toggleSite(site.id, Boolean($event))"
              />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ site.name }}</span>
                <span v-if="site.mark" class="block truncate text-xs text-zinc-500">
                  {{ site.mark }}
                </span>
              </span>
              <el-tag v-if="currentGroupName(site.id)" size="small" type="info">
                {{ currentGroupName(site.id) }}
              </el-tag>
            </label>
          </el-scrollbar>
          <p class="mt-3 text-xs leading-5 text-zinc-500">
            {{ I18nT('host.siteGroups.moveHint') }}
          </p>
        </div>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="show = false">{{ I18nT('base.cancel') }}</el-button>
      <el-button type="primary" :loading="saving" @click="save">
        {{ I18nT('common.action.save') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script lang="ts" setup>
  import { computed, ref, watch } from 'vue'
  import { I18nT } from '@lang/index'
  import { AppStore } from '@/store/app'
  import { MessageSuccess, MessageWarning } from '@/util/Element'
  import { SITE_GROUP_COLORS, SITE_GROUP_DEFAULT_COLOR, findSiteGroup } from './SiteGroupLogic'
  import { SiteGroups } from './SiteGroupStore'

  const props = withDefaults(
    defineProps<{
      modelValue: boolean
      groupId?: string
      preselectedSiteIds?: number[]
    }>(),
    {
      groupId: undefined,
      preselectedSiteIds: () => []
    }
  )
  const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    saved: []
  }>()

  const appStore = AppStore()
  const show = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value)
  })
  const name = ref('')
  const color = ref(SITE_GROUP_DEFAULT_COLOR)
  const selectedSiteIds = ref<number[]>([])
  const search = ref('')
  const saving = ref(false)

  const sites = computed(() => appStore.hosts.filter((host) => !host.type || host.type === 'php'))
  const visibleSites = computed(() => {
    const query = search.value.toLocaleLowerCase()
    if (!query) return sites.value
    return sites.value.filter(
      (site) =>
        site.name.toLocaleLowerCase().includes(query) ||
        `${site.mark ?? ''}`.toLocaleLowerCase().includes(query)
    )
  })

  const currentGroupName = (siteId: number) => {
    const group = findSiteGroup(SiteGroups.groups, siteId)
    return group && group.id !== props.groupId ? group.name : ''
  }

  const toggleSite = (siteId: number, checked: boolean) => {
    selectedSiteIds.value = checked
      ? [...new Set([...selectedSiteIds.value, siteId])]
      : selectedSiteIds.value.filter((id) => id !== siteId)
  }

  const reset = async () => {
    await SiteGroups.load()
    const group = SiteGroups.groups.find((item) => item.id === props.groupId)
    name.value = group?.name ?? ''
    color.value = group?.color ?? SITE_GROUP_DEFAULT_COLOR
    selectedSiteIds.value = group ? [...group.siteIds] : [...new Set(props.preselectedSiteIds)]
    search.value = ''
  }

  watch(
    () => props.modelValue,
    (value) => {
      if (value) reset().then()
    }
  )

  const save = async () => {
    const groupName = name.value.trim()
    if (!groupName) {
      MessageWarning(I18nT('host.siteGroups.nameRequired'))
      return
    }
    const duplicate = SiteGroups.groups.some(
      (group) =>
        group.id !== props.groupId &&
        group.name.toLocaleLowerCase() === groupName.toLocaleLowerCase()
    )
    if (duplicate) {
      MessageWarning(I18nT('host.siteGroups.nameExists'))
      return
    }
    saving.value = true
    try {
      const input = {
        name: groupName,
        color: color.value || SITE_GROUP_DEFAULT_COLOR,
        siteIds: selectedSiteIds.value
      }
      if (props.groupId) {
        await SiteGroups.update(props.groupId, input)
      } else {
        await SiteGroups.create(input)
      }
      MessageSuccess(I18nT('base.success'))
      emit('saved')
      show.value = false
    } finally {
      saving.value = false
    }
  }
</script>

<style scoped>
  .site-group-color-swatch {
    width: 26px;
    height: 26px;
    border: 2px solid transparent;
    border-radius: 9999px;
    cursor: pointer;
  }

  .site-group-color-swatch.active {
    border-color: var(--el-text-color-primary);
    box-shadow:
      0 0 0 2px var(--el-bg-color),
      0 0 0 4px var(--el-border-color);
  }

  .site-group-site-list {
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
  }

  .site-group-site-option {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    cursor: pointer;
  }

  .site-group-site-option + .site-group-site-option {
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .site-group-site-option:hover {
    background: var(--el-fill-color-light);
  }
</style>
