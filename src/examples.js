// Exemplos prontos (e-mail, CEP, CPF, data, telefone)
export const examples = [
  {
    id: "email",
    label: "E-mail",
    pattern: "(?<usuario>[\\w.+-]+)@(?<dominio>[\\w-]+(?:\\.[\\w-]+)+)",
    flags: "gi",
    text: "Contato: ana.silva@exemplo.com.br ou BIA@teste.com\nInválido: sem-arroba.com, joao@",
  },
  {
    id: "cep",
    label: "CEP",
    pattern: "\\b\\d{5}-?\\d{3}\\b",
    flags: "g",
    text: "São Paulo: 01310-100\nRio de Janeiro: 20040002\nNão é CEP: 1234-56",
  },
  {
    id: "cpf",
    label: "CPF",
    pattern: "\\b\\d{3}\\.\\d{3}\\.\\d{3}-\\d{2}\\b",
    flags: "g",
    text: "Cliente 1: 123.456.789-09\nCliente 2: 987.654.321-00\nSem máscara: 12345678909",
  },
  {
    id: "data",
    label: "Data",
    pattern: "\\b(?<dia>\\d{2})/(?<mes>\\d{2})/(?<ano>\\d{4})\\b",
    flags: "g",
    text: "Pedido em 01/01/2027, entrega prevista para 15/01/2027.\nFormato ISO: 2027-01-20",
  },
  {
    id: "telefone",
    label: "Telefone",
    pattern: "\\(?\\d{2}\\)?\\s?9?\\d{4}-?\\d{4}",
    flags: "g",
    text: "Fixo: (11) 3456-7890\nCelular: (21) 98765-4321\nSem DDD: 3456 7890",
  },
];
