declare type JsonPrimitive = string | number | boolean | null;
declare type JsonValue = Parameters<<T>(value: T) => T>[0];
