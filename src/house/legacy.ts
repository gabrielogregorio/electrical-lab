/** Names used by files saved before the code moved to English. They are only translated when a file is read. */
export const ROLES: Record<string, string> = { fase: 'phase', neutro: 'neutral', terra: 'earth', retorno: 'switched', viajante: 'traveler' };
export const USES: Record<string, string> = { quarto: 'bedroom', sala: 'living', cozinha: 'kitchen', servico: 'laundry', banheiro: 'bathroom', corredor: 'hallway', varanda: 'balcony', garagem: 'garage', externo: 'outdoor', outro: 'other' };
export const KINDS: Record<string, string> = { som: 'speaker', fliperama: 'arcade', roteador: 'router', ventilador: 'fan', ventiladorteto: 'ceilingfan', aquecedor: 'heater', climatizador: 'aircooler', geladeira: 'fridge', fogao: 'stove', cafeteira: 'coffeemaker', ferro: 'iron', secador: 'hairdryer', abajur: 'lamp', aspirador: 'vacuum', cama: 'doublebed', camasolteiro: 'singlebed', mesa: 'table', pia: 'sink', vaso: 'toilet', escada: 'stairs', guardaroupa: 'wardrobe', criado: 'nightstand', cadeira: 'chair', poltrona: 'armchair', mesacentro: 'coffeetable', estante: 'bookshelf', tapete: 'rug', planta: 'plant', quadro: 'picture', espelho: 'mirror', sinuca: 'pooltable', piscina: 'pool', churrasqueira: 'grill', banco: 'bench', arvore: 'tree', arbusto: 'bush', carro: 'car', armario: 'cabinet', box: 'showerbox' };
export const FINISHES: Record<string, string> = { tinta: 'paint', tijolo: 'brick', azulejo: 'tile', madeira: 'wood', concreto: 'concrete', pedra: 'stone', listras: 'stripes', taco: 'parquet', porcelanato: 'porcelain', ladrilho: 'checker', carpete: 'carpet', grama: 'grass', quatro: 'hip', duas: 'gable', uma: 'shed', platibanda: 'parapet', laje: 'slab', nenhum: 'none', ceramica: 'clay', telhaplana: 'flattile' };
export const BOARDS: Record<string, string> = { fenolite: 'phenolic', ilhada: 'perfboard' };

export function current<T>(names: Record<string, string>, value: T): T {
  return typeof value === 'string' && Object.hasOwn(names, value) ? names[value] as T : value;
}
