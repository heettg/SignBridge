import * as React from "react"
import { cn } from "../../lib/utils"

const Card = React.forwardRef(({ className, glass = true, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "rounded-2xl text-textBase",
      glass ? "glass-panel" : "bg-surface",
      className
    )}
    {...props}
  />
))
Card.displayName = "Card"

export { Card }
