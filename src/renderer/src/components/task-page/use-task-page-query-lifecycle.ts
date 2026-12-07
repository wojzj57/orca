import { useCallback, useLayoutEffect, useRef, useState } from 'react'

export function useTaskPageQueryLifecycle(scopeKey: string) {
  const paginationGenerationRef = useRef(0)
  const inFlight = useRef<AbortController | null>(null)
  const [paginationLoading, setPaginationLoading] = useState(false)
  const [loadingTargetPage, setLoadingTargetPage] = useState<number | null>(null)

  const invalidate = useCallback(() => {
    paginationGenerationRef.current += 1
    inFlight.current?.abort()
    inFlight.current = null
    setPaginationLoading(false)
    setLoadingTargetPage(null)
  }, [])

  useLayoutEffect(() => {
    invalidate()
    return () => {
      paginationGenerationRef.current += 1
      inFlight.current?.abort()
      inFlight.current = null
    }
  }, [scopeKey, invalidate])

  const loadPage = useCallback(
    async <Result>(
      page: number,
      read: (signal: AbortSignal) => Promise<Result>,
      commit: (result: Result) => void,
      onError?: (error: unknown) => void
    ): Promise<boolean> => {
      if (inFlight.current) {
        return false
      }
      const generation = paginationGenerationRef.current
      const session = new AbortController()
      inFlight.current = session
      setPaginationLoading(true)
      setLoadingTargetPage(page)
      try {
        const result = await read(session.signal)
        if (session.signal.aborted || generation !== paginationGenerationRef.current) {
          return false
        }
        commit(result)
        return true
      } catch (error) {
        if (!session.signal.aborted && generation === paginationGenerationRef.current) {
          onError?.(error)
        }
        return false
      } finally {
        if (inFlight.current === session) {
          inFlight.current = null
          setPaginationLoading(false)
          setLoadingTargetPage(null)
        }
      }
    },
    []
  )

  return {
    paginationGenerationRef,
    paginationLoading,
    setPaginationLoading,
    loadingTargetPage,
    setLoadingTargetPage,
    invalidate,
    loadPage
  }
}
