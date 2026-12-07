import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/**
 * 胶囊按钮：全圆角、按下时轻微缩放的触感反馈。
 * 尺寸与既有调用保持一致（h-9 / h-8 / h-10 / h-8 w-8），避免各页面布局错位。
 */
const buttonVariants = cva(
  'ios-press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-40',
  {
    variants: {
      variant: {
        /* 主按钮带蓝色投影，在浅蓝底上更立体 */
        default:
          'bg-primary text-primary-foreground shadow-[0_6px_16px_rgba(59,158,255,0.3)] hover:bg-primary/90',
        destructive: 'bg-danger text-white shadow-sm hover:bg-danger/90',
        /* 次要按钮是浅蓝填充，没有描边 */
        outline: 'bg-secondary text-secondary-foreground hover:bg-secondary/70',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-secondary/70',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 px-3.5 text-xs',
        lg: 'h-11 px-6',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

export interface ButtonProps
  extends React.ComponentProps<'button'>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button'
  return <Comp className={cn(buttonVariants({ variant, size, className }))} {...props} />
}

export { buttonVariants }
