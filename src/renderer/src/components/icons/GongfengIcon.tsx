import { cn } from '@/lib/class-names'

export function GongfengIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="66 66 168 168"
      width="1em"
      height="1em"
      aria-hidden="true"
      focusable="false"
      className={cn('grayscale', className)}
    >
      <path
        className="fill-muted-foreground"
        d="M106 75.25H164.75V87.5H99.25Z
           M90.5 102.75H209.5L216.5 115H83.5Z
           M74.5 130.25H139.5V142.5H67.5Z
           M120.5 157.75H189V170H120.5Z
           M197.5 157.75H233L226 170H197.5Z
           M83 185.25H217L210 197.5H90Z
           M99 212.5H110.5V224.75H106Z"
      />
      <path
        className="fill-foreground"
        d="M173.75 75.25H193.75L200.75 87.5H173.75Z
           M149.5 130.25H225.5L232.5 142.5H149.5Z
           M67 157.75H110.75V170H74Z
           M119.5 212.5H201.25L194.25 224.75H119.5Z"
      />
    </svg>
  )
}
