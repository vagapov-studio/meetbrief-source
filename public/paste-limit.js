// Проверка перед вставкой: браузер считает CRLF как один перевод строки.
export function fitsPaste(value,start,end,text,limit){
  return value.length-(end-start)+text.replace(/\r\n?/g,'\n').length<=limit;
}
