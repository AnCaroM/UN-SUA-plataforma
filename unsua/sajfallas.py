"""Códigos de falla del SAJ R6 (registros 0x6014–0x6019, «FaultMSG»).

Fuente: «SAJ Modbus Communication Protocol» v7.2 (2022-11-18), sección 4.5.1
«PLUS/R5, R6 17-50K, and C6 Fault Register Resolution»
(copia: https://github.com/wimb0/saj_modbus/blob/main/map-modbus-communication-protocol-saj-r5-r6-c6.pdf).

FaultMSG son tres palabras de 32 bits, la más significativa primero:
ErrorData0 = 0x6014 (alta) · 0x6015 (baja), ErrorData1 = 0x6016 · 0x6017,
ErrorData2 = 0x6018 · 0x6019. En UN-SUA esos registros se guardan como
`fault_word_1` … `fault_word_6`. Los bits reservados no se traducen.
Son códigos del equipo, no diagnósticos.
"""

# (palabra de 32 bits, máscara) -> (código, texto original, texto en español)
TABLA = {
    (0, 0x80000000): (81, "Lost Communication D<->C", "Sin comunicación interna D↔C"),
    (0, 0x00100000): (87, "Master Arc Error", "Arco eléctrico detectado"),
    (0, 0x00080000): (48, "Master Fan4 Error", "Falla del ventilador 4"),
    (0, 0x00040000): (47, "Master Fan3 Error", "Falla del ventilador 3"),
    (0, 0x00020000): (46, "Master Fan2 Error", "Falla del ventilador 2"),
    (0, 0x00010000): (45, "Master Fan1 Error", "Falla del ventilador 1"),
    (0, 0x00008000): (86, "Master DRM0 Error", "Orden DRM0"),
    (0, 0x00004000): (44, "Master Grid NE Voltage Error", "Tensión neutro–tierra de la red"),
    (0, 0x00002000): (43, "Master DC SPD Error", "Protección contra sobretensiones DC"),
    (0, 0x00001000): (42, "Master AC SPD Error", "Protección contra sobretensiones AC"),
    (0, 0x00000800): (41, "Master HW Current High", "Corriente alta (hardware)"),
    (0, 0x00000200): (39, "Master HWPV Current High", "Corriente PV alta (hardware)"),
    (0, 0x00000100): (38, "Master HWBus Voltage High", "Tensión del bus alta (hardware)"),
    (0, 0x00000040): (84, "Master PVInput Error", "Error en la entrada PV"),
    (0, 0x00000020): (83, "Master Arc Device Error", "Error del detector de arco"),
    (0, 0x00000010): (37, "Master Islanding Error", "Funcionamiento en isla detectado"),
    (0, 0x00000008): (36, "Master PV Voltage High Error", "Tensión PV alta"),
    (0, 0x00000004): (35, "Master Grid Phase Error", "Error de fases de la red"),
    (0, 0x00000002): (34, "Master Bus Voltage Low", "Tensión del bus baja"),
    (0, 0x00000001): (33, "Master Bus Voltage High", "Tensión del bus alta"),
    (1, 0x80000000): (32, "Master Bus Voltage Balance Error", "Desbalance de la tensión del bus"),
    (1, 0x40000000): (31, "Master ISO Error", "Aislamiento bajo"),
    (1, 0x20000000): (30, "Master Phase3 DCI Error", "Componente DC en L3"),
    (1, 0x10000000): (29, "Master Phase2 DCI Error", "Componente DC en L2"),
    (1, 0x08000000): (28, "Master Phase1 DCI Error", "Componente DC en L1"),
    (1, 0x04000000): (27, "Master GFCI Error", "Corriente residual (GFCI)"),
    (1, 0x00800000): (24, "Master No Grid Error", "Sin red"),
    (1, 0x00040000): (19, "Master Frequency Low", "Frecuencia de la red baja"),
    (1, 0x00020000): (18, "Master Frequency High", "Frecuencia de la red alta"),
    (1, 0x00004000): (15, "Master Voltage 10Min High", "Tensión media de 10 min alta"),
    (1, 0x00002000): (14, "Master Phase3 Voltage Low", "Tensión baja en L3"),
    (1, 0x00001000): (13, "Master Phase3 Voltage High", "Tensión alta en L3"),
    (1, 0x00000800): (12, "Master Phase2 Voltage Low", "Tensión baja en L2"),
    (1, 0x00000400): (11, "Master Phase2 Voltage High", "Tensión alta en L2"),
    (1, 0x00000200): (10, "Master Phase1 Voltage Low", "Tensión baja en L1"),
    (1, 0x00000100): (9, "Master Phase1 Voltage High", "Tensión alta en L1"),
    (1, 0x00000080): (8, "Master Current Sensor Error", "Error del sensor de corriente"),
    (1, 0x00000040): (7, "Master DCI Device Error", "Error del medidor de componente DC"),
    (1, 0x00000020): (6, "Master GFCI Device Error", "Error del medidor de corriente residual"),
    (1, 0x00000008): (4, "Master Temperature Low Error", "Temperatura baja"),
    (1, 0x00000004): (3, "Master Temperature High Error", "Temperatura alta"),
    (1, 0x00000002): (2, "Master EEPROM Error", "Error de memoria"),
    (1, 0x00000001): (1, "Master Relay Error", "Error del relé"),
    (2, 0x04000000): (76, "Slave PV Voltage High Error", "Tensión PV alta (esclavo)"),
    (2, 0x02000000): (75, "HW PV Curr High Error", "Corriente PV alta (hardware)"),
    (2, 0x01000000): (74, "PV Input Mode Error", "Modo de entrada PV"),
    (2, 0x00800000): (73, "Slave No Grid Error", "Sin red (esclavo)"),
    (2, 0x00040000): (68, "Slave Frequency Low", "Frecuencia baja (esclavo)"),
    (2, 0x00020000): (67, "Slave Frequency High", "Frecuencia alta (esclavo)"),
    (2, 0x00010000): (66, "Slave Phase3 Voltage Low", "Tensión baja en L3 (esclavo)"),
    (2, 0x00008000): (65, "Slave Phase3 Voltage High", "Tensión alta en L3 (esclavo)"),
    (2, 0x00004000): (64, "Slave Phase2 Voltage Low", "Tensión baja en L2 (esclavo)"),
    (2, 0x00002000): (63, "Slave Phase2 Voltage High", "Tensión alta en L2 (esclavo)"),
    (2, 0x00001000): (62, "Slave Phase1 Voltage Low", "Tensión baja en L1 (esclavo)"),
    (2, 0x00000800): (61, "Slave Phase1 Voltage High", "Tensión alta en L1 (esclavo)"),
}

# Códigos de baja tensión por fase: se cruzan con el vatímetro.
BAJA_TENSION = {10: 1, 12: 2, 14: 3, 62: 1, 64: 2, 66: 3}


def decodificar(words):
    """`words`: los seis registros `fault_word_1..6` (None se toma como 0).

    Devuelve los códigos activos en orden, cada uno con su registro y bit originales.
    """
    w = [int(x or 0) for x in words]
    fallas = []
    for (palabra, mascara), (codigo, original, texto) in TABLA.items():
        alta, baja = w[2 * palabra], w[2 * palabra + 1]
        if ((alta << 16) | baja) & mascara:
            registro = 0x6014 + 2 * palabra + (0 if mascara > 0xFFFF else 1)
            bit = (mascara >> 16 if mascara > 0xFFFF else mascara).bit_length() - 1
            fallas.append({"codigo": codigo, "texto": texto, "original": f"Code {codigo:02d}: {original}",
                           "registro": f"0x{registro:04X}", "bit": bit})
    return sorted(fallas, key=lambda f: f["codigo"])
