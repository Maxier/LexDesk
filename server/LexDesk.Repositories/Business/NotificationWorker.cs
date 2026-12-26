using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;

namespace LexDesk.Repositories.Business;

// The broker transports only event IDs. Recipient lists and message contents stay in PostgreSQL.
internal sealed class NotificationWorker(IBusinessOutbox outbox, Uri broker, string queue,
    IWorkspaceNotifier notifier, ILogger<NotificationWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var factory = new ConnectionFactory { Uri = broker, AutomaticRecoveryEnabled = false, RequestedConnectionTimeout = TimeSpan.FromSeconds(4) };
        while (!ct.IsCancellationRequested)
        {
            try { await Pump(factory, ct); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception ex)
            {
                log.LogWarning("通知队列连接中断，将重新连接 ({Reason})", ex.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(3), ct);
            }
        }
    }

    private async Task Pump(ConnectionFactory factory, CancellationToken ct)
    {
        await using var connection = await factory.CreateConnectionAsync("LexDesk OA", ct);
        await using var publisher = await connection.CreateChannelAsync(new CreateChannelOptions(true, true), ct);
        await using var receiver = await connection.CreateChannelAsync(cancellationToken: ct);
        await publisher.QueueDeclareAsync(queue, durable: true, exclusive: false, autoDelete: false, cancellationToken: ct);
        await receiver.BasicQosAsync(0, 16, false, ct);
        var consumer = new AsyncEventingBasicConsumer(receiver);
        consumer.ReceivedAsync += async (_, message) =>
        {
            if (message.Body.Length != 16) { await receiver.BasicRejectAsync(message.DeliveryTag, false, ct); return; }
            try
            {
                // Only signal after the inbox transaction commits. A failed push
                // can be retried without inserting a second message or incrementing delivery.
                var id = new Guid(message.Body.Span);
                if (await outbox.DeliverAsync(id, ct) is { } audience)
                {
                    await notifier.ChangedAsync(audience, ct);
                    await outbox.PushedAsync(id, ct);
                }
                await receiver.BasicAckAsync(message.DeliveryTag, false, ct);
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                log.LogWarning("通知投递失败，将重试 ({Reason})", ex.GetType().Name);
                await Task.Delay(500, ct);
                await receiver.BasicNackAsync(message.DeliveryTag, false, true, ct);
            }
        };
        await receiver.BasicConsumeAsync(queue, false, consumer, ct);
        while (connection.IsOpen && publisher.IsOpen && receiver.IsOpen && !ct.IsCancellationRequested)
        {
            var id = await outbox.NextAsync(ct);
            if (id is null) { await Task.Delay(500, ct); continue; }
            await publisher.BasicPublishAsync("", queue, mandatory: true,
                basicProperties: new BasicProperties { Persistent = true, MessageId = id.ToString() },
                body: id.Value.ToByteArray(), cancellationToken: ct);
            await outbox.PublishedAsync(id.Value, ct);
        }
    }
}
