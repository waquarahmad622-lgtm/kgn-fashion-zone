-- Run the K.G.N. verified-order WhatsApp sender each minute. It does not call out with no eligible work.
select cron.schedule('kgn-order-whatsapp-dispatch','* * * * *',
  'select private.kgn_tick_order_whatsapp_dispatch()');
