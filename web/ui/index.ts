// Componentes de interfaz de UN-SUA. Este módulo no lleva "use client": así las vistas de servidor
// pueden usar `Button.Root` sin entrar en un módulo de cliente con notación de punto.
export { Button, ButtonGroup, FancyButton } from "./botones";
export { Alert, Badge, Divider } from "./indicadores";
export { Hint, Input, Label } from "./campos";
export { Table } from "./tabla";
import { TabMenuVerticalContent, TabMenuVerticalIcon, TabMenuVerticalList, TabMenuVerticalRoot, TabMenuVerticalTrigger } from "./menu";

export const TabMenuVertical = {
  Root: TabMenuVerticalRoot,
  List: TabMenuVerticalList,
  Trigger: TabMenuVerticalTrigger,
  Icon: TabMenuVerticalIcon,
  Content: TabMenuVerticalContent,
};
