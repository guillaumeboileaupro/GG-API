declare type JsonPrimitive = string | number | boolean | null;
declare type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
