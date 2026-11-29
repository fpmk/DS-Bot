declare module '@deepseek-ai/schemastery' {
  interface SchemaLike {
    volatile(): SchemaLike
    default(value: unknown): SchemaLike
  }
  interface ZLike {
    object(shape: Record<string, SchemaLike>): SchemaLike
    union(items: SchemaLike[]): SchemaLike
    const(value: string): SchemaLike
    boolean(): SchemaLike
    number(): SchemaLike
    string(): SchemaLike
  }
  const z: ZLike
  export default z
}
