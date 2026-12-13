export function AssetName({ name }: { name: string }) {
  const characters = Array.from(name)
  if (characters.length <= 5) return <span className="truncate" title={name}>{name}</span>
  return (
    <span className="flex min-w-0 whitespace-nowrap" title={name}>
      <span className="overflow-hidden text-ellipsis whitespace-pre">{characters.slice(0, -5).join("")}</span>
      <span className="max-w-[65%] shrink-0 overflow-hidden text-ellipsis whitespace-pre">{characters.slice(-5).join("")}</span>
    </span>
  )
}
