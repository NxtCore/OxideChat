<script setup lang="ts">
import type { SwitchRootEmits, SwitchRootProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { useAttrs } from "vue"
import { reactiveOmit } from "@vueuse/core"
import {
  SwitchRoot,
  SwitchThumb,
  useForwardPropsEmits,
} from "reka-ui"
import { cn } from "@/lib/utils"
import { useFormField } from "~/components/ui/field/context"

const props = defineProps<SwitchRootProps & { class?: HTMLAttributes["class"] }>()

const emits = defineEmits<SwitchRootEmits>()
const attrs = useAttrs()
const field = useFormField()

const delegatedProps = reactiveOmit(props, "class")

const forwarded = useForwardPropsEmits(delegatedProps, emits)
</script>

<template>
  <SwitchRoot
    v-slot="slotProps"
    v-bind="forwarded"
    data-slot="switch"
    :id="(props.id ?? (attrs.id as string | undefined)) ?? field?.id.value"
    :aria-labelledby="(attrs['aria-labelledby'] as string | undefined) ?? (attrs['aria-label'] ? undefined : field?.labelId.value)"
    :aria-invalid="attrs['aria-invalid'] !== undefined ? (attrs['aria-invalid'] as boolean | 'true' | 'false') : (field?.invalid.value ? 'true' : undefined)"
    :aria-describedby="(attrs['aria-describedby'] as string | undefined) ?? field?.describedBy.value"
    :class="cn(
      'peer data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=unchecked]:bg-muted data-[state=unchecked]:border-input focus-visible:border-ring focus-visible:ring-ring inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border shadow-xs transition-all outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50',
      props.class,
    )"
  >
    <SwitchThumb
      data-slot="switch-thumb"
      :class="cn('bg-background data-[state=unchecked]:bg-foreground/70 dark:data-[state=checked]:bg-primary-foreground pointer-events-none block size-3.5 rounded-full ring-0 transition-transform data-[state=checked]:translate-x-[calc(100%-1px)] data-[state=unchecked]:translate-x-0.5')"
    >
      <slot name="thumb" v-bind="slotProps" />
    </SwitchThumb>
  </SwitchRoot>
</template>
