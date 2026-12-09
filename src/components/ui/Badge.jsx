import * as React from "react"
import { cn } from "../../lib/utils"

function Badge({ className, variant = "default", ...props }) {
  const variants = {
    default: "bg-primary/20 text-primary border border-primary/30",
    secondary: "bg-white/10 text-textBase border border-white/20",
    success: "bg-teal-500/20 text-teal-400 border border-teal-500/30",
    warning: "bg-yellow-500/20 text-yellow-400 border border-yellow-500/30",
  }

  return (
    <div
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold select-none shadow-sm",
        variants[variant],
        className
      )}
      {...props}
    />
  )
}

export { Badge }
